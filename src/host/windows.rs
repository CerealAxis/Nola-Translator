use crate::{settings, Desktop, Reply};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};
use tauri_plugin_opener::OpenerExt;

static MENU_ID: AtomicU64 = AtomicU64::new(0);
static TOAST_ID: AtomicU64 = AtomicU64::new(0);
static TOASTS: std::sync::Mutex<(bool, Vec<Value>)> = std::sync::Mutex::new((false, Vec::new()));
static SCALE: AtomicU64 = AtomicU64::new(100);

pub fn refresh_scale(app: &AppHandle) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let path = std::path::PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_default())
            .join("System32/reg.exe");
        if let Ok(output) = std::process::Command::new(path)
            .args([
                "query",
                r"HKCU\Software\Microsoft\Accessibility",
                "/v",
                "TextScaleFactor",
            ])
            .creation_flags(0x08000000)
            .output()
        {
            let scale = String::from_utf8_lossy(&output.stdout)
                .split_whitespace()
                .find_map(|s| {
                    s.strip_prefix("0x")
                        .and_then(|n| u64::from_str_radix(n, 16).ok())
                })
                .filter(|n| (100..=225).contains(n))
                .unwrap_or(100);
            if SCALE.swap(scale, Ordering::SeqCst) != scale {
                let _ = app.emit("app:system-text-scale-changed", [scale]);
            }
        }
    }
    #[cfg(not(windows))]
    let _ = app;
}

pub fn allowed(label: &str, ch: &str) -> bool {
    if label == "voice-assistant" {
        return matches!(
            ch,
            "assistant:command" | "assistant:ready" | "assistant:focus"
        );
    }
    if matches!(
        ch,
        "app:get-settings"
            | "word-rules:snapshot"
            | "text-processing:snapshot"
            | "diagnostics:ui-activity"
            | "app:overlay-error"
            | "app:open-main-page"
    ) {
        return true;
    }
    match label {
        "overlay" | "overlay-menu" => {
            (ch.starts_with("overlay:") && (ch != "overlay:start-session" || label == "overlay"))
                || matches!(
                    ch,
                    "engine:get-state"
                        | "engine:list-resources"
                        | "engine:session-snapshot"
                        | "app:update-settings"
                        | "app:open-appearance"
                        | "engine:set-session-paused"
                        | "engine:stop-session"
                        | "engine:control-speech"
                        | "engine:resolve-playback"
                        | "meeting:list"
                        | "meeting-mode:snapshot"
                        | "meeting-mode:set-paused"
                        | "meeting-mode:stop"
                        | "runtime:settings"
                        | "feature-activity:snapshot"
                        | "translation:has-credential"
                )
        }
        "overlay-toast" => matches!(
            ch,
            "app:overlay-toast-dismissed"
                | "app:overlay-toast-ready"
                | "app:overlay-toast-action"
                | "runtime:settings"
        ),
        "performance-monitor" => ch == "model-gateway:performance-snapshot",
        label if label.starts_with("screen-") => {
            matches!(
                ch,
                "screen:bootstrap" | "screen:snapshot" | "screen:command"
            ) || (label == "screen-game" && ch == "game:snapshot")
        }
        _ => false,
    }
}

fn init(app: &AppHandle) -> String {
    let platform = if cfg!(windows) {
        "win32"
    } else if cfg!(target_os = "macos") {
        "darwin"
    } else {
        "linux"
    };
    let scale = SCALE.load(Ordering::SeqCst);
    let host = json!({"platform":platform,"systemTextScale":scale,"preferences":settings(app)["appearance"],"theme":settings(app)["theme"],"arch":if cfg!(target_arch="aarch64"){"arm64"}else{"x64"},
        "macOSMajor":if cfg!(target_os="macos"){std::process::Command::new("sw_vers").arg("-productVersion").output().ok()
            .and_then(|o|String::from_utf8_lossy(&o.stdout).split('.').next()?.parse().ok()).unwrap_or(0)}else{0},
        "XDG_SESSION_TYPE":std::env::var("XDG_SESSION_TYPE").ok(),"WAYLAND_DISPLAY":std::env::var("WAYLAND_DISPLAY").ok()});
    let theme = match settings(app)["theme"].as_str() {
        Some("dark") => "dark",
        Some("light") => "light",
        _ => "system",
    };
    format!("Object.defineProperty(window,'nolaHost',{{value:{host}}});window.nolaTranslator={{getDesktopAppearanceBoot:()=>({{theme:'{theme}',systemTextScale:{scale},variables:{{}},data:{{}}}})}}")
}

pub fn builder<'a>(
    app: &'a AppHandle,
    label: &str,
    url: &str,
) -> WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
    let mut builder = WebviewWindowBuilder::new(app, label, WebviewUrl::App(url.into()));
    if cfg!(debug_assertions) && std::env::var_os("NOLA_DEV_DATA_ROOT").is_some() {
        builder = builder.data_directory(app.state::<Desktop>().root.join("test-webview"));
    }
    builder
        .title("Nola Translator")
        .disable_drag_drop_handler()
        .initialization_script(init(app))
        .on_navigation(local_webview_url)
}

pub(crate) fn local_webview_url(url: &tauri::Url) -> bool {
    (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
        || (url.scheme() == "http" && url.host_str() == Some("tauri.localhost"))
        || (cfg!(debug_assertions)
            && url.scheme() == "http"
            && url.host_str() == Some("localhost")
            && url.port() == Some(1420))
}

pub fn show(app: &AppHandle, label: &str) -> tauri::Result<()> {
    if let Some(w) = app.get_webview_window(label) {
        w.unminimize()?;
        w.show()?;
        w.set_focus()?;
    }
    Ok(())
}

pub fn request_quit(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if !crate::services::activity()["owner"].is_null()
            || crate::realtime::reserve_maintenance().is_none()
        {
            let _ = show(&app, "main");
            let _ = app.emit_to("main", "app:quit-requested", Vec::<Value>::new());
        } else {
            crate::quit(&app)
        }
    });
}

pub fn setup(app: &AppHandle) -> tauri::Result<()> {
    refresh_scale(app);
    let settings = settings(app);
    let root = &app.state::<Desktop>().root;
    let first = settings["onboardingStatus"] == "pending"
        || (!root.join("settings.json").exists()
            && !root.join("meetings").exists()
            && !root.join("models").exists());
    let (width, height) = app
        .primary_monitor()?
        .map(|m| {
            let work = m.work_area().size.to_logical::<f64>(m.scale_factor());
            (
                (work.width * 0.9).floor().min(1180.),
                (work.height * 0.9).floor().min(780.),
            )
        })
        .unwrap_or((1180., 780.));
    let w = builder(
        app,
        "main",
        if first {
            "index.html#/onboarding"
        } else if std::env::args_os().nth(1).is_some_and(|arg| arg == "--translate-game") {
            "index.html#/game-translation/offline"
        } else {
            "index.html"
        },
    )
    .inner_size(width, height)
    .min_inner_size(760f64.min(width), 560f64.min(height))
    .center()
    .decorations(!cfg!(windows));
    #[cfg(target_os = "macos")]
    let w = w
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true);
    let _window = w.build()?;
    #[cfg(windows)]
    if let Err(error) = crate::game::register_drop(&_window) {
        eprintln!("Could not register offline game drop handler: {error}");
    }
    #[cfg(windows)]
    if let Ok(handle) = _window.hwnd() {
        use tauri::utils::platform::WINDOWS_APP_ICON_RESOURCE_ID;
        use windows_sys::Win32::{
            Foundation::HINSTANCE,
            UI::WindowsAndMessaging::{
                GetWindowLongPtrW, LoadIconW, SendMessageW, GWLP_HINSTANCE, ICON_BIG, WM_SETICON,
            },
        };

        // Tauri sets the small window icon. Set the large icon for the taskbar too.
        let icon_resource = usize::from(WINDOWS_APP_ICON_RESOURCE_ID) as *const u16;
        unsafe {
            let instance = GetWindowLongPtrW(handle.0, GWLP_HINSTANCE) as HINSTANCE;
            if !instance.is_null() {
                let icon = LoadIconW(instance, icon_resource);
                if !icon.is_null() {
                    SendMessageW(handle.0, WM_SETICON, ICON_BIG as usize, icon as isize);
                }
            }
        }
    }
    let lang = settings["uiLanguage"].as_str().unwrap_or("auto");
    let (open, exit) = match lang {
        "zh-CN" => ("打开 Nola", "退出"),
        "zh-HK" | "zh-TW" => ("開啟 Nola", "退出"),
        "ko" => ("Nola 열기", "종료"),
        "ja" => ("Nola を開く", "終了"),
        _ => ("Open Nola", "Quit"),
    };
    let open = MenuItem::with_id(app, "show", open, true, None::<&str>)?;
    let exit = MenuItem::with_id(app, "exit", exit, true, None::<&str>)?;
    TrayIconBuilder::with_id("nola")
        .tooltip("Nola Translator")
        .icon(tauri::image::Image::from_bytes(include_bytes!(
            "../../build/tray.png"
        ))?)
        .menu(&Menu::with_items(app, &[&open, &exit])?)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, e| match e.id.as_ref() {
            "exit" => request_quit(app),
            "show" => {
                let _ = show(app, "main");
            }
            "screen" => {
                let _ = show(app, "main");
                let _ = app.emit_to("main", "app:main-page-requested", ["#/screen-translation"]);
            }
            id => {
                let _ = app.emit_to("main", "tray:command", id);
            }
        })
        .on_tray_icon_event(|tray, e| {
            if matches!(
                e,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                let _ = show(tray.app_handle(), "main");
            }
        })
        .build(app)?;
    Ok(())
}

pub fn refresh_overlay(app: &AppHandle, previous_mode: &Value) -> tauri::Result<()> {
    let Some(window) = app.get_webview_window("overlay") else {
        return Ok(());
    };
    let prefs = &settings(app)["overlay"];
    window.set_always_on_top(prefs["alwaysOnTop"] != false)?;
    let Some(monitor) = window.current_monitor()? else {
        return Ok(());
    };
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    let size = area.size.to_logical::<f64>(scale);
    let position = area.position.to_logical::<f64>(scale);
    let line = |show: &str, font: &str, height: &str, fallback: f64, spacing: f64| {
        if prefs[show] != false {
            prefs[font].as_f64().unwrap_or(fallback) * prefs[height].as_f64().unwrap_or(spacing)
        } else {
            0.
        }
    };
    let lines = [
        line("showSource", "fontSize", "lineHeight", 17., 1.3),
        line(
            "showTranslation",
            "translationFontSize",
            "translationLineHeight",
            16.,
            1.35,
        ),
    ];
    let n = lines.iter().filter(|h| **h > 0.).count() as f64;
    let min_height = (30. + n * lines[0].max(lines[1]) + 6. * (n - 1.).max(0.))
        .ceil()
        .min(size.height);
    window.set_min_size(Some(LogicalSize::new(420., min_height)))?;
    let mode = &prefs["mode"];
    if mode != previous_mode && (mode == "top" || mode == "bottom") {
        let actual = window.outer_size()?.to_logical::<f64>(scale);
        let x = position.x + (size.width - actual.width) / 2.;
        let y = position.y
            + if mode == "top" {
                24.
            } else {
                size.height - actual.height - 24.
            };
        window.set_position(LogicalPosition::new(x, y))?;
    }
    Ok(())
}

fn overlay(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    if let Some(win) = app.get_webview_window("overlay") {
        return Ok(win);
    }
    let mut w = builder(app, "overlay", "index.html?overlay=1")
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .always_on_top(settings(app)["overlay"]["alwaysOnTop"] != false)
        .visible(false)
        .min_inner_size(420., 80.);
    if let Some(screen) = app.primary_monitor()? {
        let position = screen
            .work_area()
            .position
            .to_logical::<f64>(screen.scale_factor());
        let size = screen
            .work_area()
            .size
            .to_logical::<f64>(screen.scale_factor());
        let width = (size.width * 0.46).round().clamp(560., 940.);
        w = w.inner_size(width, 218.).position(
            position.x + (size.width - width) / 2.,
            position.y + size.height - 242.,
        );
    }
    let window = w.build()?;
    refresh_overlay(app, &Value::Null)?;
    Ok(window)
}

fn menu(app: &AppHandle, request: &Value) -> Reply {
    let owner = overlay(app).map_err(|e| e.to_string())?;
    let scale = owner.scale_factor().map_err(|e| e.to_string())?;
    let pos = owner
        .inner_position()
        .map_err(|e| e.to_string())?
        .to_logical::<f64>(scale);
    let anchor = &request["anchor"];
    let x = pos.x + anchor["x"].as_f64().ok_or("INVALID_ARGUMENT")?;
    let y = pos.y + anchor["y"].as_f64().ok_or("INVALID_ARGUMENT")?;
    let width = anchor["width"]
        .as_f64()
        .ok_or("INVALID_ARGUMENT")?
        .clamp(0., 1024.);
    let height = anchor["height"]
        .as_f64()
        .ok_or("INVALID_ARGUMENT")?
        .clamp(0., 300.);
    let monitor = owner
        .current_monitor()
        .ok()
        .flatten()
        .ok_or("overlayWindowUnavailable")?;
    let position = monitor.work_area().position.to_logical::<f64>(scale);
    let size = monitor.work_area().size.to_logical::<f64>(scale);
    let confirm = request["kind"] == "confirm";
    let above = y - position.y;
    let below = size.height - above - height;
    let max = ((above.max(below) - 40.).min(size.height * 0.45)).clamp(30., 320.);
    let (w, h) = if confirm {
        (332., 180.)
    } else {
        (width.max(260.) + 32., max + height + 40.)
    };
    let left = (if confirm {
        x + (width - w) / 2.
    } else {
        x - 16.
    })
    .clamp(position.x, position.x + (size.width - w).max(0.));
    let top = (if confirm {
        y + (height - h) / 2.
    } else if above >= below {
        y + height + 16. - h
    } else {
        y - 16.
    })
    .clamp(position.y, position.y + (size.height - h).max(0.));
    let mut payload = request.clone();
    payload["id"] = json!(MENU_ID.fetch_add(1, Ordering::SeqCst) + 1);
    payload["placement"] = json!(if !confirm && above >= below {
        "top"
    } else {
        "bottom"
    });
    payload["triggerX"] = json!(x - left);
    payload["maxHeight"] = json!(if confirm { 180. } else { max });
    let surface = if let Some(win) = app.get_webview_window("overlay-menu") {
        win
    } else {
        builder(app, "overlay-menu", "index.html?overlay=1&overlayMenu=1")
            .transparent(true)
            .decorations(false)
            .shadow(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .visible(false)
            .build()
            .map_err(|e| e.to_string())?
    };
    surface
        .set_size(LogicalSize::new(w, h))
        .map_err(|e| e.to_string())?;
    surface
        .set_position(LogicalPosition::new(left, top))
        .map_err(|e| e.to_string())?;
    *app.state::<MenuState>().0.lock().unwrap() = Some(payload.clone());
    surface
        .emit("overlay:menu-changed", [payload])
        .map_err(|e| e.to_string())?;
    Ok(Value::Null)
}

#[derive(Default)]
pub struct MenuState(std::sync::Mutex<Option<Value>>);

fn update_tray(app: &AppHandle, value: &Value) -> tauri::Result<()> {
    let Some(tray) = app.tray_by_id("nola") else {
        return Ok(());
    };
    let menu = Menu::new(app)?;
    for (index, item) in value["items"]
        .as_array()
        .into_iter()
        .flatten()
        .take(24)
        .enumerate()
    {
        if item.is_null() {
            menu.append(&tauri::menu::PredefinedMenuItem::separator(app)?)?;
        } else if let Some(label) = item["label"].as_str() {
            let id = item["id"]
                .as_str()
                .map(String::from)
                .unwrap_or_else(|| format!("activity-{index}"));
            let enabled = item["id"].is_string() && item["enabled"] != false;
            menu.append(&MenuItem::with_id(app, id, label, enabled, None::<&str>)?)?;
        }
    }
    tray.set_tooltip(value["title"].as_str())?;
    tray.set_menu(Some(menu))
}

pub async fn handle(w: &WebviewWindow, ch: &str, args: &[Value]) -> Option<Reply> {
    let app = w.app_handle();
    let ctx = app.state::<Desktop>();
    let a = args.first().unwrap_or(&Value::Null);
    let over = app.get_webview_window("overlay");
    let result: tauri::Result<()> = match ch {
        "app:window:minimize" => w.minimize(),
        "app:window:toggle-maximize" | "app:window:is-maximized" => {
            if ch.ends_with("toggle-maximize") {
                if let Err(e) = if w.is_maximized().unwrap_or(false) {
                    w.unmaximize()
                } else {
                    w.maximize()
                } {
                    return Some(Err(e.to_string()));
                }
            }
            return Some(w.is_maximized().map(Value::Bool).map_err(|e| e.to_string()));
        }
        "app:window:close" => {
            if settings(app)["closeBehavior"] == "quit" {
                request_quit(app);
                Ok(())
            } else {
                w.hide()
            }
        }
        "app:request-quit" => {
            request_quit(app);
            Ok(())
        }
        "app:confirm-quit" => {
            crate::quit(app);
            Ok(())
        }
        "app:restart" => {
            crate::shutdown(app, true, false);
            Ok(())
        }
        "tray:update" => update_tray(app, a),
        "app:open-main-page" | "app:open-appearance" | "runtime:settings" => {
            let payload = if ch == "runtime:settings" && a == "engine" {
                json!("torch")
            } else {
                a.clone()
            };
            show(app, "main").and_then(|_| {
                app.emit_to(
                    "main",
                    if ch == "app:open-main-page" {
                        "app:main-page-requested"
                    } else {
                        "app:appearance-requested"
                    },
                    [payload],
                )
            })
        }
        "app:open-default-browser" | "app:open-release-page" => {
            let Some(url) = a.as_str() else {
                return Some(open_browser().await);
            };
            if !url.starts_with("https://") {
                return Some(Err("INVALID_ARGUMENT".into()));
            }
            return Some(
                app.opener()
                    .open_url(url, None::<&str>)
                    .map(|_| Value::Null)
                    .map_err(|e| e.to_string()),
            );
        }
        "app:overlay-error" | "app:overlay-toast-preview" => toast(w, a),
        "app:overlay-toast-ready" if w.label() == "overlay-toast" => {
            let mut queued = TOASTS.lock().unwrap();
            queued.0 = true;
            return Some(Ok(Value::Array(std::mem::take(&mut queued.1))));
        }
        "app:overlay-toast-dismissed" if w.label() == "overlay-toast" => w.hide(),
        "app:overlay-toast-action" if w.label() == "overlay-toast" && a == "retry-session" => {
            app.emit_to("overlay", "app:overlay-toast-action", [a])
        }
        "overlay:is-visible" => {
            return Some(Ok(json!(over
                .is_some_and(
                    |o| o.is_visible().unwrap_or(false) && !o.is_minimized().unwrap_or(false)
                ))))
        }
        "overlay:start-session" if w.label() == "overlay" => {
            return Some(crate::realtime::start_from_overlay(app, a).await);
        }
        "overlay:show" => {
            ctx.overlay_owns_session
                .store(a != "workspace", Ordering::SeqCst);
            let r = overlay(app).and_then(|o| {
                o.unminimize()?;
                o.show()?;
                app.emit("overlay:visibility-changed", [true])
            });
            return Some(r.map(|_| json!(true)).map_err(|e| e.to_string()));
        }
        "overlay:hide" | "overlay:close" | "overlay:minimize" => {
            if ch == "overlay:close" && ctx.overlay_owns_session.swap(false, Ordering::SeqCst) {
                let id = crate::realtime::snapshot().await["sessionId"].take();
                if !id.is_null() {
                    if let Err(e) = crate::engine::handle(app, "engine:stop-session", &[id]).await {
                        return Some(Err(e));
                    }
                }
            }
            over.map_or(Ok(()), |o| {
                if ch == "overlay:minimize" {
                    o.minimize()
                } else {
                    o.hide()
                }
            })
            .and_then(|_| app.emit("overlay:visibility-changed", [false]))
        }
        "overlay:set-locked" => over.map_or(Ok(()), |o| {
            let locked = a == true;
            o.set_resizable(!locked)?;
            app.emit("overlay:locked-changed", [locked])
        }),
        "overlay:resize" => over.map_or(Ok(()), |o| {
            o.set_size(LogicalSize::new(
                a.as_f64().unwrap_or(820.).clamp(420., 4096.),
                args.get(1)
                    .and_then(Value::as_f64)
                    .unwrap_or(218.)
                    .clamp(80., 2160.),
            ))
        }),
        "overlay:open-menu" => return Some(menu(app, a)),
        "overlay:menu-ready" => {
            return Some(Ok(app
                .state::<MenuState>()
                .0
                .lock()
                .unwrap()
                .clone()
                .unwrap_or_default()))
        }
        "overlay:present-menu" | "overlay:close-menu" => {
            if a.as_u64() != Some(MENU_ID.load(Ordering::SeqCst)) {
                return Some(Ok(Value::Null));
            }
            if ch == "overlay:present-menu" {
                show(app, "overlay-menu")
            } else {
                app.state::<MenuState>().0.lock().unwrap().take();
                app.get_webview_window("overlay-menu")
                    .map_or(Ok(()), |menu| {
                        let return_focus = menu.is_focused().unwrap_or(false);
                        menu.hide()?;
                        if return_focus {
                            if let Some(owner) = over.filter(|win| win.is_visible().unwrap_or(false))
                            {
                                owner.set_focus()?;
                            }
                        }
                        Ok(())
                    })
            }
        }
        "model-gateway:open-performance-monitor" => {
            if app.get_webview_window("performance-monitor").is_none() {
                if let Err(e) =
                    builder(app, "performance-monitor", "performance-monitor.html").build()
                {
                    return Some(Err(e.to_string()));
                }
            }
            show(app, "performance-monitor")
        }
        _ => return None,
    };
    Some(
        result
            .map(|_| {
                if ch == "overlay:set-locked" {
                    json!(a == true)
                } else {
                    Value::Null
                }
            })
            .map_err(|e| e.to_string()),
    )
}

fn toast(source: &WebviewWindow, message: &Value) -> tauri::Result<()> {
    let app = source.app_handle();
    if message["message"]
        .as_str()
        .is_none_or(|s| s.trim().is_empty() || s.chars().count() > 500)
    {
        return Ok(());
    }
    let window = if let Some(window) = app.get_webview_window("overlay-toast") {
        window
    } else {
        TOASTS.lock().unwrap().0 = false;
        builder(
            app,
            "overlay-toast",
            "index.html?overlayToast=1&theme=system",
        )
        .inner_size(460., 190.)
        .visible(false)
        .focused(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .build()?
    };
    if let Some(m) = source.current_monitor()? {
        let p = m.work_area().position.to_logical::<f64>(m.scale_factor());
        let s = m.work_area().size.to_logical::<f64>(m.scale_factor());
        window.set_position(LogicalPosition::new(
            p.x + s.width - 480.,
            p.y + s.height - 210.,
        ))?;
    }
    {
        let mut queue = TOASTS.lock().unwrap();
        if queue.0 {
            window.emit("app:main-error-notification", [message])?
        } else {
            queue.1.push(message.clone());
        }
    }
    window.show()?;
    let generation = TOAST_ID.fetch_add(1, Ordering::SeqCst) + 1;
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(13)).await;
        if TOAST_ID.load(Ordering::SeqCst) == generation {
            let _ = window.hide();
            TOASTS.lock().unwrap().1.clear();
        }
    });
    Ok(())
}

#[cfg(windows)]
async fn open_browser() -> Reply {
    async fn registry(path: &str, name: &[&str]) -> Result<String, String> {
        let exe =
            std::path::PathBuf::from(std::env::var_os("SystemRoot").ok_or("browserUnavailable")?)
                .join("System32/reg.exe");
        let result = tokio::process::Command::new(exe)
            .arg("query")
            .arg(path)
            .args(name)
            .creation_flags(0x08000000)
            .output()
            .await
            .map_err(|e| e.to_string())?;
        String::from_utf8_lossy(&result.stdout)
            .lines()
            .find_map(|s| s.split_once("REG_SZ").map(|(_, v)| v.trim().to_owned()))
            .ok_or_else(|| "browserUnavailable".into())
    }
    let id = registry(
        r"HKCU\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\http\UserChoice",
        &["/v", "ProgId"],
    )
    .await?;
    if id.contains(['\\', '/']) {
        return Err("browserUnavailable".into());
    }
    let value = registry(&format!(r"HKCR\{id}\shell\open\command"), &["/ve"]).await?;
    let (path, options) = if let Some(quoted) = value.strip_prefix('"') {
        quoted.split_once('"').ok_or("browserUnavailable")?
    } else {
        value.split_once(' ').unwrap_or((&value, ""))
    };
    let file = std::path::Path::new(path);
    if !file.is_absolute() || !file.is_file() {
        return Err("browserUnavailable".into());
    }
    let flags = options
        .split_whitespace()
        .filter(|s| !s.contains('%') && !matches!(*s, "--single-argument" | "-url" | "--url"));
    std::process::Command::new(file)
        .args(flags)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(Value::Null)
}
#[cfg(not(windows))]
async fn open_browser() -> Reply {
    Err("browserUnavailable".into())
}
