#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod auth;
mod broadcast;
mod browser;
mod browser_integrations;
mod comic;
mod data;
mod document_drafts;
mod download_network;
mod engine;
mod game;
mod gateway;
mod language;
mod media;
mod meeting;
mod migration;
mod realtime;
mod runtimes;
mod screen;
mod services;
mod stores;
mod system;
mod video;
mod voice_assistant;
mod voices;
mod windows;
mod workbench;

use serde_json::Value;
use std::{
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

type Reply = Result<Value, String>;
struct Desktop {
    root: PathBuf,
    storage: PathBuf,
    client: reqwest::Client,
    quitting: AtomicBool,
    overlay_owns_session: AtomicBool,
}

fn read_json(path: &Path) -> Value {
    std::fs::File::open(path)
        .ok()
        .and_then(|f| serde_json::from_reader(std::io::BufReader::new(f)).ok())
        .unwrap_or_default()
}

fn valid_id(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 128
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn settings(app: &AppHandle) -> Value {
    read_json(&app.state::<Desktop>().root.join("settings.json"))
}

#[tauri::command]
async fn desktop(window: WebviewWindow, channel: String, args: Vec<Value>) -> Reply {
    let app = window.app_handle();
    let ctx = app.state::<Desktop>();
    let name = channel.as_str();
    let a = args.first().unwrap_or(&Value::Null);
    if window.label() != "main" && !windows::allowed(window.label(), name) {
        return Err("INVALID_SENDER".into());
    }
    if name.starts_with("desktop-data:") || name.starts_with("storage:") {
        return data::handle(app, name, &args).await;
    }
    let _data = data::access()?;
    if name.starts_with("document-drafts:") {
        return document_drafts::handle(&ctx.root, name, a);
    }
    if name.starts_with("assistant:") {
        return voice_assistant::handle(&window, name, a).await;
    }
    if name.starts_with("migration:") && window.label() == "main" {
        return migration::handle(app, name, &args).await;
    }
    if name.starts_with("obs:") || name.starts_with("share:") {
        return broadcast::handle(app, name, &args).await;
    }
    if name == "browser:asr" {
        return browser_integrations::asr(app, &args).await;
    }
    if name == "browser:subtitles" {
        windows::show(app, "main").map_err(|e| e.to_string())?;
        app.emit_to("main", name, [a]).map_err(|e| e.to_string())?;
        return Ok(Value::Null);
    }
    if name.starts_with("browser:") {
        return browser::handle(app, name, &args).await;
    }
    if name.starts_with("realtime:") {
        return realtime::handle(app, name, &args).await;
    }
    if name.starts_with("game:") {
        return game::handle(app, name, &args).await;
    }
    if name.starts_with("screen:") {
        return screen::handle(&window, name, &args).await;
    }
    if name.starts_with("cloud-model:") || name == "hub:model-card" {
        return language::cloud(app, name, &args).await;
    }
    if name.starts_with("diagnostics:") || name.contains("virtual-cable") {
        return system::handle(app, name, &args).await;
    }
    if name == "meeting:waveform" {
        return stores::waveform(app, &ctx.root, a).await;
    }
    if name == "meeting:search" {
        let generation = stores::begin_meeting_search();
        if a.as_str().is_some_and(|query| query.trim().is_empty()) {
            return Ok(Value::Array(Vec::new()));
        }
        let root = ctx.root.clone();
        return tokio::task::spawn_blocking(move || {
            let _data = _data;
            stores::search_meetings(&root, &args, generation)
        })
        .await
        .map_err(|error| error.to_string())?;
    }
    if name.starts_with("meeting-mode:") {
        return meeting::handle(app, name, &args).await;
    }
    if name.starts_with("voices:") {
        return voices::handle(app, &ctx.root, name, &args).await;
    }
    let change_resource = name == "model:configure"
        || (name == "engine:manage-resource"
            && matches!(
                args.get(1).and_then(Value::as_str),
                Some("install" | "remove")
            ));
    let _reservation = if change_resource
        || matches!(
            name,
            "runtime:prepare" | "runtime:install" | "runtime:uninstall"
        ) {
        match realtime::reserve_maintenance() {
            Some(guard) => Some(guard),
            None if meeting::active() => return Err("FEATURE_CONFLICT:meeting".into()),
            None if change_resource => return Err("resourceInUse".into()),
            None => return Err("sessionAlreadyRunning".into()),
        }
    } else {
        None
    };
    if name == "text-processing:vndb" {
        return stores::vndb(a.as_str().ok_or("INVALID_ARGUMENT")?).await;
    }
    if name == "text-processing:preview" {
        return engine::response(
            engine::backend(app, reqwest::Method::POST, "text-processing/apply")
                .await?
                .json(a),
        )
        .await;
    }
    if name.starts_with("engine:")
        || matches!(
            name,
            "model:configure" | "hub:search" | "hub:install" | "hub:inspect"
        )
    {
        return engine::handle(app, name, &args).await;
    }
    if (name.starts_with("runtime:") && name != "runtime:settings") || name.starts_with("offline:")
    {
        return runtimes::handle(app, &ctx.storage, name, &args).await;
    }
    if name.starts_with("translation:") || name.starts_with("nola-account:") {
        return auth::handle(app, name, &args).await;
    }
    if name.starts_with("video:") {
        return video::handle(app, &ctx.root, name, &args).await;
    }
    if name == "app:agent-workspace" || name.starts_with("workbench:") {
        return workbench::handle(app, &ctx.root, name, &args).await;
    }
    if name.starts_with("comic:") && !name.starts_with("comic:flush-") {
        return comic::handle(app, &ctx.root, name, &args).await;
    }
    if name.starts_with("model-gateway:") && name != "model-gateway:open-performance-monitor" {
        return gateway::handle(app, name, &args).await;
    }
    let previous_mode = if name == "app:update-settings" {
        settings(app)["overlay"]["mode"].clone()
    } else {
        Value::Null
    };
    if let Some(result) = stores::handle(app, &ctx.root, name, &args) {
        if name == "app:update-settings" && result.is_ok() {
            let _ = windows::refresh_overlay(app, &previous_mode);
            gateway::configure(app).await
        }
        return result;
    }
    if let Some(result) = windows::handle(&window, name, &args).await {
        return result;
    }
    services::handle(app, name, &args).await
}

fn quit(app: &AppHandle) {
    shutdown(app, false, false)
}
fn shutdown(app: &AppHandle, restart: bool, flushed: bool) {
    let ctx = app.state::<Desktop>();
    if !ctx.quitting.swap(true, Ordering::SeqCst) {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            if !flushed {
                if let Err(error) = services::flush(&app).await {
                    app.state::<Desktop>()
                        .quitting
                        .store(false, Ordering::SeqCst);
                    let _ = windows::show(&app, "main");
                    system::log(&app, "comic.save", Value::String(error));
                    return;
                }
            }
            #[cfg(target_os = "linux")]
            let _ = system::handle(&app, "app:remove-virtual-cable", &[]).await;
            browser::shutdown(&app).await;
            game::shutdown(&app).await;
            meeting::end(&app).await;
            let _ = engine::restart(&app).await;
            if restart {
                app.request_restart()
            } else {
                app.exit(0)
            }
        });
    }
}

fn main() {
    let mut args = std::env::args_os().skip(1);
    if args.next().is_some_and(|arg| arg == "--play-exported-web") {
        let result = match (args.next(), args.next(), args.next()) {
            (Some(directory), Some(entry), None) => game::play_exported_web(
                std::path::Path::new(&directory),
                std::path::Path::new(&entry),
            ),
            _ => Err("invalidGamePath".into()),
        };
        if let Err(cause) = result {
            eprintln!("Could not start the exported web game: {cause}");
            std::process::exit(1);
        }
        return;
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            let _ = windows::show(app, "main");
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(engine::Workers::default())
        .manage(windows::MenuState::default())
        .register_uri_scheme_protocol("nola-audio", |context, request| {
            media::serve(context.app_handle(), request)
        })
        .invoke_handler(tauri::generate_handler![
            desktop,
            comic::stage,
            video::video_stage,
            auth::feedback_upload
        ])
        .setup(|app| {
            let data::DataRoot { path: root, legacy_model_root } =
                data::resolve_root(app.handle())?;
            std::fs::create_dir_all(&root)?;
            stores::recover_meetings(&root);
            let startup = stores::startup_settings(&root).unwrap_or_else(|error| {
                eprintln!("Could not migrate context settings: {error}");
                read_json(&root.join("settings.json"))
            });
            let storage = startup["modelStoragePath"]
                .as_str()
                .map(PathBuf::from)
                .filter(|p| p.is_absolute())
                .or(legacy_model_root)
                .unwrap_or_else(|| root.clone());
            let client = reqwest::Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(Duration::from_secs(5))
                .build()?;
            app.manage(Desktop {
                root,
                storage,
                client,
                quitting: false.into(),
                overlay_owns_session: false.into(),
            });
            system::log(app.handle(), "startup", Value::Null);
            #[cfg(target_os = "linux")]
            if runtimes::bundle_dir(app.handle()).is_some() {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(reason) = system::handle(&handle, "app:install-virtual-cable", &[]).await {
                        system::log(
                            &handle,
                            "virtualCable.configure",
                            serde_json::json!({"reason": reason}),
                        );
                    }
                });
            }
            windows::setup(app.handle())?;
            Ok(())
        })
        .on_window_event(|window, event| {
            let app = window.app_handle();
            match event {
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    if app.state::<Desktop>().quitting.load(Ordering::SeqCst) {
                        return;
                    }
                    if window.label() == "main" && settings(app)["closeBehavior"] == "quit" {
                        windows::request_quit(app);
                        return;
                    }
                    if window.label() == "voice-assistant" {
                        let _ = app.emit_to(
                            "main",
                            "assistant:command",
                            serde_json::json!({"action":"close"}),
                        );
                        return;
                    }
                    let _ = window.hide();
                    if window.label() == "overlay" {
                        let _ = app.emit("overlay:visibility-changed", [false]);
                    }
                }
                tauri::WindowEvent::Focused(true) if window.label() == "main" => {
                    let app = app.clone();
                    tauri::async_runtime::spawn_blocking(move || windows::refresh_scale(&app));
                }
                tauri::WindowEvent::Resized(_) if window.label() == "main" => {
                    let _ = window.emit(
                        "app:window:maximized-changed",
                        [window.is_maximized().unwrap_or(false)],
                    );
                }
                _ => (),
            }
        })
        .build(tauri::generate_context!())
        .expect("Nola desktop startup failed")
        .run(|_, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                video::cleanup();
            }
        });
}
