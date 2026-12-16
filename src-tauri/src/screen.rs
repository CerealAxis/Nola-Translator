//! Screen capture, target geometry, hotkeys and overlay windows. Only the main window can capture.
use crate::{
    engine::{backend, response},
    read_json, settings, windows, Desktop, Reply,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::Cursor,
    sync::{LazyLock, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tokio::sync::oneshot;
use uuid::Uuid;
use xcap::{
    image::{imageops, ImageFormat, RgbaImage},
    Monitor, Window,
};

static SNAPSHOT: Mutex<Value> = Mutex::new(Value::Null);
static SHORTCUTS: Mutex<Vec<String>> = Mutex::new(Vec::new());
static PENDING: LazyLock<Mutex<HashMap<String, oneshot::Sender<Reply>>>> =
    LazyLock::new(Default::default);
fn err(e: impl ToString) -> String {
    e.to_string()
}

pub(crate) fn sources() -> Reply {
    let mut items = vec![];
    for display in Monitor::all().map_err(err)? {
        if let Ok(id) = display.id() {
            items.push(json!({"id":format!("screen:{id}:0"),"kind":"screen","name":display.friendly_name().or_else(|_|display.name()).unwrap_or_else(|_|id.to_string()),"preview":""}));
        }
    }
    for window in Window::all().map_err(err)? {
        if !eligible(&window) {
            continue;
        }
        if let (Ok(id), Ok(title)) = (window.id(), window.title()) {
            if !title.trim().is_empty() {
                items.push(json!({"id":format!("window:{id}:0"),"kind":"window","name":title,"preview":"","processLabel":window.app_name().unwrap_or_default()}));
            }
        }
    }
    Ok(json!(items))
}

fn eligible(w: &Window) -> bool {
    w.pid().is_ok_and(|p| p != std::process::id() && p != 0)
}

pub(crate) fn target_window(source: &str) -> Result<Window, String> {
    let id = source
        .strip_prefix("window:")
        .and_then(|s| s.split(':').next()?.parse::<u32>().ok())
        .ok_or("targetUnavailable")?;
    Window::all()
        .map_err(err)?
        .into_iter()
        .find(|w| w.id().ok() == Some(id) && eligible(w))
        .ok_or("targetUnavailable".into())
}

enum Target {
    Screen(Monitor),
    App(Window),
}
impl Target {
    fn find(source: &str, x: i32, y: i32) -> Result<Self, String> {
        if source.starts_with("window:") {
            return target_window(source).map(Self::App);
        }
        if let Some(id) = source
            .strip_prefix("screen:")
            .and_then(|s| s.split(':').next()?.parse::<u32>().ok())
        {
            return Monitor::all()
                .map_err(err)?
                .into_iter()
                .find(|m| m.id().ok() == Some(id))
                .map(Self::Screen)
                .ok_or("targetUnavailable".into());
        }
        Monitor::from_point(x, y).map(Self::Screen).map_err(err)
    }
    fn bounds(&self) -> Reply {
        let (display, x, y, w, h, name, source, focused, minimized, identity) = match self {
            Self::Screen(m) => (
                m.clone(),
                m.x(),
                m.y(),
                m.width(),
                m.height(),
                m.name(),
                format!("screen:{}:0", m.id().map_err(err)?),
                true,
                false,
                String::new(),
            ),
            Self::App(a) => (
                a.current_monitor().map_err(err)?,
                a.x(),
                a.y(),
                a.width(),
                a.height(),
                a.title(),
                format!("window:{}:0", a.id().map_err(err)?),
                a.is_focused().unwrap_or(true),
                a.is_minimized().unwrap_or(true),
                format!(
                    "{}:{}",
                    a.pid().map_err(err)?,
                    a.app_name().unwrap_or_default()
                ),
            ),
        };
        Ok(
            json!({"id":source,"name":name.unwrap_or_default(),"identity":identity,"x":x.map_err(err)?,"y":y.map_err(err)?,
            "width":w.map_err(err)?,"height":h.map_err(err)?,"focused":focused,"minimized":minimized,
            "display":{"id":display.id().map_err(err)?.to_string(),"width":display.width().map_err(err)?,"height":display.height().map_err(err)?,"scale":display.scale_factor().unwrap_or(1.0)}}),
        )
    }
}

#[derive(Default)]
struct Sample {
    previous: Vec<u8>,
    recognized: Vec<u8>,
}
static SAMPLES: LazyLock<Mutex<HashMap<String, Sample>>> = LazyLock::new(Default::default);
fn similar(a: &[u8], b: &[u8], threshold: f64) -> bool {
    a.len() == b.len()
        && a.chunks_exact(4)
            .zip(b.chunks_exact(4))
            .filter(|(l, r)| (0..3).map(|i| l[i].abs_diff(r[i]) as u32).sum::<u32>() > 54)
            .count() as f64
            <= threshold * a.len() as f64 / 4.0
}

fn capture(request: &Value) -> Reply {
    let target = Target::find(request["id"].as_str().ok_or("invalidConfig")?, 0, 0)?;
    let regions = request["regions"]
        .as_array()
        .filter(|a| !a.is_empty() && a.len() <= 64)
        .ok_or("regionsMissing")?;
    let image = match target {
        Target::Screen(m) => m.capture_image(),
        Target::App(w) => {
            let bounds = Target::App(w.clone()).bounds()?;
            if bounds["identity"] != request["identity"] {
                return Err("targetChanged".into());
            }
            w.capture_image()
        }
    }
    .map_err(err)?;
    let (w, h) = image.dimensions();
    if w == 0 || h == 0 {
        return Err("targetUnavailable".into());
    }
    let mut frames = vec![];
    for r in regions {
        let id = r["id"]
            .as_str()
            .filter(|id| Uuid::parse_str(id).is_ok())
            .ok_or("invalidConfig")?;
        let length = |field: &str, base: u32| {
            r[field]
                .as_f64()
                .filter(|n| (0.0..=1.0).contains(n))
                .map(|n| (n * base as f64).round() as u32)
                .ok_or("invalidConfig")
        };
        let x = length("x", w)?.min(w - 1);
        let y = length("y", h)?.min(h - 1);
        let width = length("width", w)?.clamp(1, w - x);
        let height = length("height", h)?.clamp(1, h - y);
        let mut crop: RgbaImage = imageops::crop_imm(&image, x, y, width, height).to_image();
        let factor = (11_000_000.0 / (regions.len() as f64 * width as f64 * height as f64))
            .sqrt()
            .min(1920.0 / width as f64)
            .min(1080.0 / height as f64);
        if factor < 1.0 {
            crop = imageops::resize(
                &crop,
                ((width as f64 * factor).round() as u32).max(1),
                ((height as f64 * factor).round() as u32).max(1),
                imageops::FilterType::Triangle,
            );
        }
        if request["mode"] == "analysis" {
            let bitmap = imageops::resize(
                &crop,
                width.min(256),
                height.min(144),
                imageops::FilterType::Triangle,
            )
            .into_raw();
            let mut samples = SAMPLES.lock().map_err(err)?;
            if samples.len() > 128 {
                samples.clear();
            }
            let s = samples.entry(id.to_owned()).or_default();
            let skip = request["manual"] != true
                && (!similar(&bitmap, &s.previous, 0.05) || similar(&bitmap, &s.recognized, 0.001));
            s.previous = bitmap;
            if skip {
                continue;
            }
            s.recognized.clone_from(&s.previous);
        }
        let mut bytes = Cursor::new(Vec::new());
        crop.write_to(&mut bytes, ImageFormat::Png).map_err(err)?;
        frames.push(json!({"id":id,"image":format!("data:image/png;base64,{}",STANDARD.encode(bytes.into_inner()))}));
    }
    Ok(json!(frames))
}

pub(crate) fn save(app: &AppHandle, name: &str, value: &Value) -> Reply {
    let dir = &app.state::<Desktop>().root;
    let mut file = tempfile::NamedTempFile::new_in(dir).map_err(err)?;
    serde_json::to_writer(&mut file, value).map_err(err)?;
    file.persist(dir.join(name)).map_err(err)?;
    Ok(Value::Null)
}

pub(crate) fn window(app: &AppHandle, request: &Value) -> Reply {
    let role = request["role"]
        .as_str()
        .filter(|r| {
            matches!(
                *r,
                "toolbar" | "editor" | "overlay" | "regions" | "game-overlay"
            )
        })
        .ok_or("invalidConfig")?;
    let label = if role == "game-overlay" {
        "screen-game".into()
    } else {
        format!("screen-{role}")
    };
    let existing = app.get_webview_window(&label);
    if request["action"] == "close" || request["action"] == "hide" {
        if let Some(win) = existing {
            if request["action"] == "close" {
                win.destroy().map_err(err)?
            } else {
                win.hide().map_err(err)?
            }
        }
        return Ok(Value::Null);
    }
    let interactive = matches!(role, "toolbar" | "editor");
    let win = if let Some(win) = existing {
        win
    } else {
        let theme = match settings(app)["theme"].as_str() {
            Some("light") => "light",
            Some("dark") => "dark",
            _ => "system",
        };
        let id = request["sessionId"]
            .as_str()
            .filter(|s| Uuid::parse_str(s).is_ok())
            .unwrap_or_default();
        let url = format!("screen.html?role={role}&theme={theme}&sessionId={id}");
        let win = windows::builder(app, &label, &url)
            .transparent(true)
            .decorations(false)
            .shadow(false)
            .always_on_top(true)
            .visible(false)
            .skip_taskbar(true)
            .resizable(false)
            .focused(false)
            .focusable(interactive)
            .build()
            .map_err(err)?;
        if !interactive {
            win.set_ignore_cursor_events(true).map_err(err)?;
        }
        #[cfg(not(target_os = "linux"))]
        let _ = win.set_content_protected(true);
        #[cfg(target_os = "macos")]
        let _ = win.set_visible_on_all_workspaces(true);
        win
    };
    let rect = &request["bounds"];
    if role == "toolbar" {
        let monitor = win
            .current_monitor()
            .ok()
            .flatten()
            .or_else(|| app.primary_monitor().ok().flatten())
            .ok_or("targetUnavailable")?;
        let area = monitor.work_area();
        let px = |field: &str, default: f64| {
            (request[field].as_f64().unwrap_or(default) * monitor.scale_factor()).round() as u32
        };
        let w = px("width", 640.).clamp(1, area.size.width);
        let h = px("height", 64.).clamp(1, area.size.height);
        let right = area.position.x + (area.size.width - w) as i32;
        let bottom = area.position.y + (area.size.height - h) as i32;
        let old = win.outer_position().map_err(err)?;
        let pos = if request["action"] == "resize" {
            PhysicalPosition::new(
                old.x.clamp(area.position.x, right),
                old.y.clamp(area.position.y, bottom),
            )
        } else {
            PhysicalPosition::new(right, area.position.y)
        };
        win.set_position(pos).map_err(err)?;
        win.set_size(PhysicalSize::new(w, h)).map_err(err)?;
    } else if rect.is_object() {
        let width = rect["width"]
            .as_u64()
            .filter(|n| (1..=65535).contains(n))
            .ok_or("invalidConfig")? as u32;
        let height = rect["height"]
            .as_u64()
            .filter(|n| (1..=65535).contains(n))
            .ok_or("invalidConfig")? as u32;
        win.set_position(PhysicalPosition::new(
            rect["x"].as_i64().unwrap_or_default() as i32,
            rect["y"].as_i64().unwrap_or_default() as i32,
        ))
        .map_err(err)?;
        win.set_size(PhysicalSize::new(width, height))
            .map_err(err)?;
    }
    if !win.is_visible().map_err(err)? {
        win.show().map_err(err)?;
    }
    if role == "editor" {
        win.set_focus().map_err(err)?
    }
    Ok(Value::Null)
}

fn shortcuts(app: &AppHandle, map: &Value) -> Reply {
    let mut registered = SHORTCUTS.lock().map_err(err)?;
    let manager = app.global_shortcut();
    for key in registered.drain(..) {
        let _ = manager.unregister(key.as_str());
    }
    let mut success = true;
    for field in [
        "toggleShortcut",
        "editShortcut",
        "showRegionsShortcut",
        "stopShortcut",
        "cancelEdit",
    ] {
        let Some(value) = map[field].as_str().filter(|s| !s.is_empty()) else {
            continue;
        };
        let key = value.replace("CommandOrControl", "CmdOrCtrl");
        if manager
            .on_shortcut(key.as_str(), move |app, _, event| {
                if event.state == ShortcutState::Pressed {
                    let _ = app.emit_to("main", "screen:hotkey", field);
                }
            })
            .is_ok()
        {
            registered.push(key);
        } else {
            success = false;
        }
    }
    Ok(json!(success))
}

pub async fn handle(win: &WebviewWindow, ch: &str, args: &[Value]) -> Reply {
    let app = win.app_handle();
    let a = args.first().unwrap_or(&Value::Null);
    if ch == "screen:snapshot" {
        return Ok(SNAPSHOT.lock().map_err(err)?.clone());
    }
    if ch == "screen:bootstrap" {
        let role = win
            .label()
            .strip_prefix("screen-")
            .ok_or("INVALID_SENDER")?;
        return Ok(json!({"role":role,"snapshot":SNAPSHOT.lock().map_err(err)?.clone()}));
    }
    if ch == "screen:command" {
        let role = win.label();
        let editor = matches!(a["action"].as_str(), Some("cancelEdit" | "regions"));
        if role
            != if editor {
                "screen-editor"
            } else {
                "screen-toolbar"
            }
        {
            return Err("INVALID_SENDER".into());
        }
        let id = Uuid::new_v4().to_string();
        let (tx, rx) = oneshot::channel();
        PENDING.lock().map_err(err)?.insert(id.clone(), tx);
        let sent = app
            .emit_to("main", "screen:forward", json!({"id":id,"command":a}))
            .map_err(err);
        let result = if let Err(e) = sent {
            Err(e)
        } else {
            tokio::time::timeout(Duration::from_secs(90), rx)
                .await
                .ok()
                .and_then(Result::ok)
                .unwrap_or_else(|| Err("requestTimeout".into()))
        };
        PENDING.lock().map_err(err)?.remove(&id);
        return result;
    }
    if win.label() != "main" {
        return Err("INVALID_SENDER".into());
    }
    let root = &app.state::<Desktop>().root;
    match ch {
        "screen:result" => {
            if let Some(tx) = PENDING
                .lock()
                .map_err(err)?
                .remove(a["id"].as_str().unwrap_or_default())
            {
                let _ = tx.send(if let Some(s) = a["error"].as_str() {
                    Err(s.into())
                } else {
                    Ok(a["result"].clone())
                });
            }
            Ok(Value::Null)
        }
        "screen:read" => Ok(read_json(&root.join("screen-translation.json"))),
        "screen:write" => save(app, "screen-translation.json", a),
        "screen:window" => window(app, a),
        "screen:shortcuts" => shortcuts(app, a),
        "screen:publish" => {
            *SNAPSHOT.lock().map_err(err)? = a.clone();
            app.emit("screen:changed", [a]).map_err(err)?;
            Ok(Value::Null)
        }
        "screen:sources" => tokio::task::spawn_blocking(sources).await.map_err(err)?,
        "screen:target" => {
            let pos = app.cursor_position().map_err(err)?;
            let source = a.as_str().unwrap_or_default().to_owned();
            tokio::task::spawn_blocking(move || {
                let mut bounds = Target::find(&source, pos.x as i32, pos.y as i32)?.bounds()?;
                bounds["cursor"] = json!({"x":pos.x,"y":pos.y});
                Ok(bounds)
            })
            .await
            .map_err(err)?
        }
        "screen:capture" => {
            let request = a.clone();
            tokio::task::spawn_blocking(move || capture(&request))
                .await
                .map_err(err)?
        }
        "screen:ocr" | "screen:load" | "screen:release" => {
            let resource = a["model"]
                .as_str()
                .and_then(|s| s.strip_prefix("resource:"))
                .ok_or("ocrMissing")?;
            let route = match ch {
                "screen:load" => "screen/ocr/load",
                "screen:release" => "screen/ocr/release",
                _ => "screen/ocr",
            };
            let mut req = backend(app, reqwest::Method::POST, route)
                .await?
                .query(&[("resource_id", resource)]);
            if ch == "screen:ocr" {
                req = req.json(&a["input"]);
            }
            response(req).await
        }
        _ => Err("invalidConfiguration".into()),
    }
}
