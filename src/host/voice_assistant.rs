//! Single desktop assistant surface. Only the main controller may read a target or commit text.
#[cfg(not(windows))]
mod portable;
mod position;
#[cfg(windows)]
mod windows;
#[cfg(not(windows))]
use portable as platform;
#[cfg(windows)]
use windows as platform;

use crate::{screen, windows as desktop, Reply};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::Cursor,
    sync::{
        atomic::{AtomicBool, AtomicU64, AtomicU8, Ordering},
        LazyLock, Mutex,
    },
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

const LABEL: &str = "voice-assistant";

#[derive(Clone, Default, Serialize)]
pub struct Context {
    pub app: String,
    pub process: String,
    pub window: String,
    pub editable: Option<bool>,
    pub sensitive: bool,
    pub selected: Option<String>,
    pub truncated: bool,
}

static CURRENT: Mutex<Option<(String, platform::Target)>> = Mutex::new(None);
static VIEW: Mutex<Value> = Mutex::new(Value::Null);
static KEYS: LazyLock<Mutex<HashMap<u32, Shortcut>>> = LazyLock::new(Default::default);
static GESTURES: AtomicU64 = AtomicU64::new(0);
static LISTENING: AtomicBool = AtomicBool::new(false);
static ESCAPE: AtomicBool = AtomicBool::new(false);
const SHAKE: u64 = 1 << 16;
const PASSIVE: u8 = 1;
const FOCUSED: u8 = 2;
static PANEL: AtomicU8 = AtomicU8::new(0);

fn err(e: impl ToString) -> String {
    e.to_string()
}

fn bindings(app: &AppHandle, values: &Value) -> Reply {
    let mut next = HashMap::new();
    let mut names = serde_json::Map::new();
    for (action, value) in values.as_object().ok_or("invalidShortcut")? {
        if !matches!(action.as_str(), "input" | "translate" | "edit" | "ask") {
            return Err("invalidShortcut".into());
        }
        let Some(key) = value["key"].as_str().filter(|v| !v.is_empty()) else {
            continue;
        };
        let key: Shortcut = key
            .replace("CommandOrControl", "CmdOrCtrl")
            .parse()
            .map_err(err)?;
        if next.insert(key.id(), key).is_some() {
            return Err("shortcutConflict".into());
        }
        names.insert(key.id().to_string(), json!(action));
    }
    let mut old = KEYS.lock().map_err(err)?;
    let manager = app.global_shortcut();
    let mut added: Vec<Shortcut> = Vec::new();
    for (id, key) in &next {
        if old.contains_key(id) {
            continue;
        }
        if manager.is_registered(*key)
            || manager
                .on_shortcut(*key, |app, key, event| {
                    let _ = app.emit_to(
                        "main",
                        "assistant:trigger",
                        json!({
                            "id":key.id(), "pressed": event.state == ShortcutState::Pressed
                        }),
                    );
                })
                .is_err()
        {
            for item in added {
                let _ = manager.unregister(item);
            }
            return Err("shortcutConflict".into());
        }
        added.push(*key);
    }
    for (id, key) in old.iter() {
        if !next.contains_key(id) {
            let _ = manager.unregister(*key);
        }
    }
    *old = next;
    Ok(Value::Object(names))
}

fn cancel_shortcut(app: &AppHandle, enabled: bool) {
    let manager = app.global_shortcut();
    if !enabled {
        if ESCAPE.swap(false, Ordering::AcqRel) {
            let _ = manager.unregister("Escape");
        }
        return;
    }
    if manager.is_registered("Escape") {
        return;
    }
    if manager
        .on_shortcut("Escape", |app, _, event| {
            if event.state == ShortcutState::Pressed && ESCAPE.load(Ordering::Acquire) {
                let _ = app.emit_to("main", "assistant:command", json!({"action":"cancel"}));
            }
        })
        .is_ok()
    {
        ESCAPE.store(true, Ordering::Release);
    }
}

fn gestures(app: &AppHandle, config: &Value) {
    let shake = config["shake"] == true;
    let sensitivity = config["sensitivity"].as_u64().unwrap_or(50).clamp(1, 100);
    let clicks = config["clicks"].as_u64().unwrap_or(0).min(6);
    let flags = if shake || clicks >= 2 {
        (u64::from(shake) << 16) | (sensitivity << 8) | clicks
    } else {
        0
    };
    GESTURES.store(flags, Ordering::Release);
    listen(app);
}

fn sample_needed() -> bool {
    GESTURES.load(Ordering::Acquire) != 0 || PANEL.load(Ordering::Acquire) == PASSIVE
}

fn blur_outside(app: &AppHandle, point: (i32, i32, u8)) {
    let Some(win) = app.get_webview_window(LABEL) else {
        return;
    };
    let (Ok(origin), Ok(size)) = (win.outer_position(), win.outer_size()) else {
        return;
    };
    // Core Graphics reports points; Tauri window bounds use physical pixels.
    #[cfg(target_os = "macos")]
    let point = match win.scale_factor() {
        Ok(scale) => (
            (point.0 as f64 * scale) as i32,
            (point.1 as f64 * scale) as i32,
            point.2,
        ),
        Err(_) => return,
    };
    let inside = (origin.x..origin.x.saturating_add_unsigned(size.width)).contains(&point.0)
        && (origin.y..origin.y.saturating_add_unsigned(size.height)).contains(&point.1);
    if !inside && PANEL.load(Ordering::Acquire) == PASSIVE {
        let _ = app.emit_to("main", "assistant:command", json!({"action":"blur"}));
    }
}

fn listen(app: &AppHandle) {
    if !sample_needed() || LISTENING.swap(true, Ordering::AcqRel) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let mut state = platform::Gesture::default();
        let mut previous = None;
        loop {
            let flags = GESTURES.load(Ordering::Acquire);
            let outside = PANEL.load(Ordering::Acquire) == PASSIVE;
            if flags == 0 && !outside {
                LISTENING.store(false, Ordering::Release);
                if !sample_needed() || LISTENING.swap(true, Ordering::AcqRel) {
                    break;
                }
                state = platform::Gesture::default();
                previous = None;
                continue;
            }
            if let Some(point) = state.sample(outside) {
                if outside && previous.is_some_and(|buttons: u8| point.2 & !buttons != 0) {
                    blur_outside(&app, point);
                }
                previous = outside.then_some(point.2);
                if let Some(click) = platform::poll_gesture(
                    &mut state,
                    point,
                    flags & SHAKE != 0,
                    (flags >> 8) as u8,
                    flags as u8,
                ) {
                    let _ = app.emit_to("main", "assistant:gesture", click);
                }
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    });
}

fn surface(app: &AppHandle, a: &Value) -> Reply {
    let shape = a["shape"].as_str().unwrap_or_default();
    let cancellable = matches!(shape, "recording" | "progress");
    if !cancellable {
        cancel_shortcut(app, false);
    }
    PANEL.store(0, Ordering::Release);
    let previous = app.get_webview_window(LABEL);
    if a["shape"] == "hidden" {
        if let Some(win) = previous {
            let _ = win.set_focusable(false);
            win.hide().map_err(err)?;
        }
        return Ok(Value::Null);
    }
    let win = match previous {
        Some(win) => win,
        None => {
            let win = desktop::builder(app, LABEL, "assistant.html")
                .transparent(true)
                .decorations(false)
                .shadow(false)
                .always_on_top(true)
                .visible(false)
                .skip_taskbar(true)
                .resizable(false)
                .focused(false)
                .focusable(false)
                .build()
                .map_err(err)?;
            #[cfg(not(target_os = "linux"))]
            let _ = win.set_content_protected(true);
            #[cfg(target_os = "macos")]
            let _ = win.set_visible_on_all_workspaces(true);
            win
        }
    };
    if a["shape"] != "answer" {
        win.set_focusable(false).map_err(err)?;
    }
    position::layout(&win, a)?;
    if !win.is_visible().unwrap_or(false) {
        win.show().map_err(err)?;
    }
    if cancellable {
        cancel_shortcut(app, true);
    }
    if matches!(shape, "answer" | "menu" | "history") {
        let focused = shape == "answer" && win.is_focused().unwrap_or(false);
        PANEL.store(if focused { FOCUSED } else { PASSIVE }, Ordering::Release);
        listen(app);
    }
    Ok(Value::Null)
}

fn screenshot_window(id: &str) -> Result<String, String> {
    if id.is_empty() || ACTIVE.lock().map_err(err)?.as_str() != id {
        return Err("cancelled".into());
    }
    let now = platform::capture(false)?;
    let current = CURRENT.lock().map_err(err)?;
    let (_, target) = current
        .as_ref()
        .filter(|(key, _)| key == id)
        .ok_or("targetChanged")?;
    let context = &target.context;
    if context.sensitive || now.context.sensitive {
        return Err("sensitive".into());
    }
    #[cfg(windows)]
    if !platform::identified(target) || !platform::identified(&now) {
        return Err("targetUnavailable".into());
    }
    if context.window.is_empty()
        || context.process.is_empty()
        || context.window != now.context.window
        || context.process != now.context.process
        || !platform::same_focus(target, &now)
        || ACTIVE.lock().map_err(err)?.as_str() != id
    {
        return Err("targetChanged".into());
    }
    Ok(context.window.clone())
}

fn screenshot(id: &str) -> Reply {
    use xcap::image::{imageops, ImageFormat};
    let expected = screenshot_window(id)?;
    let window = screen::target_window(&format!("window:{expected}:0"))?;
    if !window.is_focused().unwrap_or(false) {
        return Err("targetChanged".into());
    }
    let image = window.capture_image().map_err(err)?;
    // Discard the frame if focus changed while the platform was capturing it.
    if !window.is_focused().unwrap_or(false) || screenshot_window(id)? != expected {
        return Err("targetChanged".into());
    }
    if image.width() == 0 || image.height() == 0 {
        return Err("targetUnavailable".into());
    }
    let scale = (1600. / image.width().max(image.height()) as f64).min(1.);
    let mut bytes = Cursor::new(Vec::new());
    if scale < 1. {
        imageops::resize(
            &image,
            (image.width() as f64 * scale).max(1.) as u32,
            (image.height() as f64 * scale).max(1.) as u32,
            imageops::FilterType::Triangle,
        )
        .write_to(&mut bytes, ImageFormat::Png)
        .map_err(err)?;
    } else {
        image.write_to(&mut bytes, ImageFormat::Png).map_err(err)?;
    }
    if ACTIVE.lock().map_err(err)?.as_str() != id {
        return Err("cancelled".into());
    }
    Ok(json!(format!(
        "data:image/png;base64,{}",
        STANDARD.encode(bytes.into_inner())
    )))
}

fn capture(request: Value) -> Reply {
    let read = request["selection"] == true;
    let mut target = platform::capture(false)?;
    let first = &target.context;
    if first.sensitive {
        return Err("sensitive".into());
    }
    if read {
        let full = platform::capture(true)?;
        if full.context.sensitive {
            return Err("sensitive".into());
        }
        if !platform::same_focus(&target, &full) {
            return Err("targetChanged".into());
        }
        if full.context.window != first.window || full.context.process != first.process {
            return Err("targetChanged".into());
        }
        target = full;
    }
    let id = request["id"].as_str().ok_or("invalidRequest")?;
    let result = json!(target.context);
    let mut current = CURRENT.lock().map_err(err)?;
    if ACTIVE.lock().map_err(err)?.as_str() != id {
        return Err("cancelled".into());
    }
    *current = Some((id.to_string(), target));
    Ok(result)
}

static ACTIVE: Mutex<String> = Mutex::new(String::new());

pub async fn handle(win: &WebviewWindow, channel: &str, a: &Value) -> Reply {
    let app = win.app_handle();
    let id = a["id"].as_str().unwrap_or_default();
    match channel {
        "assistant:ready" => Ok(VIEW.lock().map_err(err)?.clone()),
        "assistant:focus" => {
            if win.label() != LABEL
                || PANEL.load(Ordering::Acquire) == 0
                || VIEW.lock().map_err(err)?["shape"] != "answer"
            {
                return Err("invalidRequest".into());
            }
            win.set_focusable(true).map_err(err)?;
            win.set_focus().map_err(err)?;
            let _ = PANEL.compare_exchange(PASSIVE, FOCUSED, Ordering::AcqRel, Ordering::Acquire);
            Ok(Value::Null)
        }
        "assistant:command" => {
            if a.to_string().len() > 64000 {
                return Err("invalidRequest".into());
            }
            // A pinned answer may remain visible after its text box loses focus.
            if win.label() == LABEL
                && a["action"] == "blur"
                && PANEL
                    .compare_exchange(FOCUSED, PASSIVE, Ordering::AcqRel, Ordering::Acquire)
                    .is_ok()
            {
                let _ = win.set_focusable(false);
                listen(app);
            }
            app.emit_to("main", "assistant:command", a).map_err(err)?;
            Ok(Value::Null)
        }
        "assistant:bindings" => bindings(app, a),
        "assistant:gestures" => {
            gestures(app, a);
            Ok(Value::Null)
        }
        "assistant:surface" => surface(app, a),
        "assistant:publish" => {
            *VIEW.lock().map_err(err)? = a.clone();
            app.emit_to(LABEL, "assistant:view", a).map_err(err)?;
            Ok(Value::Null)
        }
        "assistant:position" => position::save(app, *a == "reset").await,
        "assistant:capture" => {
            *ACTIVE.lock().map_err(err)? = id.to_string();
            *CURRENT.lock().map_err(err)? = None;
            let request = a.clone();
            tokio::time::timeout(
                Duration::from_millis(2100),
                tokio::task::spawn_blocking(move || capture(request)),
            )
            .await
            .map_err(|_| "targetUnavailable")?
            .map_err(err)?
        }
        "assistant:release" => {
            let mut target = CURRENT.lock().map_err(err)?;
            let mut active = ACTIVE.lock().map_err(err)?;
            if active.as_str() == id {
                active.clear();
                *target = None;
            }
            Ok(Value::Null)
        }
        "assistant:screenshot" => {
            let id = id.to_string();
            tokio::task::spawn_blocking(move || screenshot(&id))
                .await
                .map_err(err)?
        }
        "assistant:deliver" => {
            let text = a["text"]
                .as_str()
                .filter(|t| !t.trim().is_empty() && t.len() <= 256000 && !t.contains('\0'))
                .ok_or("invalidText")?
                .to_owned();
            let target = {
                let mut current = CURRENT.lock().map_err(err)?;
                if !current.as_ref().is_some_and(|(key, _)| key == id) {
                    return Err("targetChanged".into());
                }
                current.take().ok_or("targetChanged")?.1
            };
            if target.context.sensitive
                || target.context.truncated
                || target.context.editable != Some(true)
            {
                return Err("targetChanged".into());
            }
            let id = id.to_string();
            tokio::task::spawn_blocking(move || platform::deliver(&target, &text, &id))
                .await
                .map_err(err)??;
            Ok(Value::Null)
        }
        "assistant:copy" => {
            let text = a
                .as_str()
                .filter(|t| !t.is_empty())
                .ok_or("invalidText")?
                .to_string();
            tokio::task::spawn_blocking(move || arboard::Clipboard::new()?.set_text(text))
                .await
                .map_err(err)?
                .map_err(err)?;
            Ok(Value::Null)
        }
        "assistant:show-main" => {
            desktop::show(app, "main").map_err(err)?;
            Ok(Value::Null)
        }
        _ => Err("invalidRequest".into()),
    }
}
