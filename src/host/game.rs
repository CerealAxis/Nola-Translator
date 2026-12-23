//! Game profiles and native subtitle sources. The renderer only receives opaque session identifiers.
mod component;
mod hook;
mod iostore;
mod offline;
#[cfg(windows)]
pub(crate) use offline::register_drop;
mod offline_web;
mod unity;

pub(crate) fn play_exported_web(directory: &Path, entry: &Path) -> Result<(), String> {
    offline_web::launch_exported(directory, entry)
}

use crate::{read_json, screen, Desktop, Reply};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;
use tokio::process::Command;
use uuid::Uuid;

static SNAPSHOT: Mutex<Value> = Mutex::new(Value::Null);
static CHOSEN: Mutex<Option<PathBuf>> = Mutex::new(None);
static WRITE: Mutex<()> = Mutex::new(());
fn err(e: impl ToString) -> String {
    e.to_string()
}
fn digest(path: &Path) -> Result<String, String> {
    let mut input = fs::File::open(path).map_err(err)?;
    let mut hash = Sha256::new();
    std::io::copy(&mut input, &mut hash).map_err(err)?;
    Ok(format!("{:x}", hash.finalize()))
}
fn bundle(app: &AppHandle, folder: &str) -> Result<PathBuf, String> {
    Ok(component::directory(app)?.join(folder))
}
fn executable(path: &Path) -> bool {
    if !path.is_absolute() {
        return false;
    }
    #[cfg(target_os = "macos")]
    return path.is_dir() && path.extension().is_some_and(|x| x == "app");
    #[cfg(windows)]
    return path.is_file()
        && path
            .extension()
            .is_some_and(|x| x.eq_ignore_ascii_case("exe"));
    #[cfg(target_os = "linux")]
    {
        use std::io::Read;
        use std::os::unix::fs::PermissionsExt;
        let mut bytes = [0; 4];
        path.metadata()
            .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
            && fs::File::open(path)
                .and_then(|mut f| f.read_exact(&mut bytes))
                .is_ok()
            && bytes == *b"\x7fELF"
    }
}

fn choose(app: &AppHandle) -> Reply {
    let picker = app.dialog().file();
    #[cfg(windows)]
    let picker = picker.add_filter("Windows executable", &["exe"]);
    #[cfg(target_os = "macos")]
    let picker = picker.add_filter("macOS", &["app"]);
    let Some(selection) = picker.blocking_pick_file() else {
        return Ok(Value::Null);
    };
    let path = selection.into_path().map_err(err)?;
    if !executable(&path) {
        return Err("invalidExecutable".into());
    }
    *CHOSEN.lock().map_err(err)? = Some(path.clone());
    Ok(
        json!({"executable":path,"name":path.file_stem().and_then(|v|v.to_str()).unwrap_or("Game").chars().take(80).collect::<String>()}),
    )
}
fn save(app: &AppHandle, path: &Path, doc: &Value) -> Reply {
    let _guard = WRITE.lock().map_err(err)?;
    let previous = read_json(path);
    if doc["version"] != 1
        || doc["revision"].as_u64() != previous["revision"].as_u64().unwrap_or(0).checked_add(1)
    {
        return Err("revisionConflict".into());
    }
    let mut selected = CHOSEN.lock().map_err(err)?;
    for item in doc["profiles"].as_array().ok_or("invalidConfiguration")? {
        if let Some(exe) = item["executable"].as_str() {
            let unchanged = previous["profiles"]
                .as_array()
                .into_iter()
                .flatten()
                .any(|p| p["id"] == item["id"] && p["executable"] == exe);
            if !unchanged && selected.as_deref() != Some(Path::new(exe)) {
                return Err("invalidExecutable".into());
            }
        }
    }
    screen::save(app, "game-translation.json", doc)?;
    *selected = None;
    Ok(Value::Null)
}
fn launch(path: &Path, id: &Value) -> Reply {
    let doc = read_json(path);
    let item = doc["profiles"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|p| p["id"] == *id)
        .ok_or("gameMissing")?;
    let exe = Path::new(item["executable"].as_str().ok_or("invalidExecutable")?);
    if !executable(exe) {
        return Err("invalidExecutable".into());
    }
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut cmd = Command::new("/usr/bin/open");
        cmd.arg(exe);
        cmd
    };
    #[cfg(not(target_os = "macos"))]
    let mut command = Command::new(exe);
    command
        .current_dir(exe.parent().ok_or("invalidExecutable")?)
        .spawn()
        .map_err(err)?;
    Ok(Value::Null)
}
struct Record {
    id: String,
    game: String,
    target: String,
    started: i64,
    rows: std::collections::HashMap<String, (String, i64, u64)>,
}
static RECORD: Mutex<Option<Record>> = Mutex::new(None);
fn end_record(root: &Path) -> Reply {
    let mut active = RECORD.lock().map_err(err)?;
    let Some(record) = active.as_ref() else {
        return Ok(json!(false));
    };
    if record.rows.is_empty() {
        crate::stores::abandon(root, &record.id)?;
    } else {
        crate::stores::finish(root, &record.id, false)?;
    }
    *active = None;
    Ok(json!(true))
}
fn append(root: &Path, snapshot: &Value) -> Result<(), String> {
    let mut active = RECORD.lock().map_err(err)?;
    let Some(record) = active
        .as_mut()
        .filter(|r| snapshot["activeGameId"] == r.game)
    else {
        return Ok(());
    };
    for (i, line) in snapshot["lines"]
        .as_array()
        .into_iter()
        .flatten()
        .enumerate()
    {
        if line["status"] == "translating" {
            continue;
        }
        let mut id = line["id"].as_str().ok_or("invalidText")?.to_owned();
        if let Some(revision) = snapshot["screen"]["blocks"][i]["revision"].as_u64() {
            id.push_str(&format!(":{revision}"));
        }
        let signature = json!([line["text"], line["translation"]]).to_string();
        let previous = record.rows.get(&id);
        if previous.is_some_and(|row| row.0 == signature) {
            continue;
        }
        let at = previous
            .map(|row| row.1)
            .unwrap_or_else(|| chrono::Utc::now().timestamp_millis() - record.started);
        let rev = previous.map_or(0, |row| row.2 + 1);
        let mut translations = vec![];
        if let Some(text) = line["translation"].as_str().filter(|s| !s.is_empty()) {
            translations.push(json!({"targetLanguage":record.target,"text":text,"state":"complete","provider":"game"}));
        }
        crate::stores::record(
            root,
            &record.id,
            &json!({"segmentId":id,"revision":rev,"startedAtMs":at,"sourceText":line["text"],"isFinal":true,"translations":translations}),
        )?;
        record.rows.insert(id, (signature, at, rev));
    }
    Ok(())
}
pub async fn shutdown(app: &AppHandle) {
    let _ = end_record(&app.state::<Desktop>().root);
    hook::stop().await;
    unity::stop(app).await;
}
pub async fn handle(app: &AppHandle, ch: &str, args: &[Value]) -> Reply {
    let arg = args.first().unwrap_or(&Value::Null);
    let root = &app.state::<Desktop>().root;
    let file = root.join("game-translation.json");
    match ch {
        "game:component-status" => return component::status(app).await,
        "game:component-install" => {
            component::ensure(app, false).await?;
            return Ok(Value::Null);
        }
        "game:helper-start" if cfg!(windows) => component::ensure(app, false).await?,
        "game:offline-begin" if cfg!(windows) => {
            let needs_libraries =
                crate::runtimes::bundle_dir(app).is_none() || offline::needs_unity_libraries(arg)?;
            component::ensure(app, needs_libraries).await?
        }
        "game:unity-prepare" | "game:unity-connect" => component::ensure(app, false).await?,
        _ => {}
    }
    match ch {
        name if name.starts_with("game:offline-") => {
            let (app, name, arg) = (app.clone(), name.to_owned(), arg.clone());
            tauri::async_runtime::spawn_blocking(move || offline::handle(&app, &name, &arg))
                .await
                .map_err(err)?
        }
        "game:snapshot" => Ok(SNAPSHOT.lock().map_err(err)?.clone()),
        "game:read" => Ok(read_json(&file)),
        "game:save" => save(app, &file, arg),
        "game:choose" => choose(app),
        "game:launch" => launch(&file, arg),
        "game:record-start" => {
            let mut active = RECORD.lock().map_err(err)?;
            if active.is_some() {
                return Err("sessionAlreadyRunning".into());
            }
            let doc = read_json(&file);
            let profile = doc["profiles"]
                .as_array()
                .into_iter()
                .flatten()
                .find(|p| p["id"] == *arg)
                .ok_or("gameNotFound")?;
            let game = arg.as_str().ok_or("gameNotFound")?.to_owned();
            let target = profile["targetLanguage"]
                .as_str()
                .unwrap_or("zh")
                .to_owned();
            let mut cfg = json!({"game":profile,"sourceLanguage":profile["sourceLanguage"],"targetLanguages":[target]});
            let id = crate::stores::begin_session(root, &mut cfg)?;
            *active = Some(Record {
                id,
                game,
                target,
                started: chrono::Utc::now().timestamp_millis(),
                rows: Default::default(),
            });
            Ok(Value::Null)
        }
        "game:record-stop" => end_record(root),
        "game:clipboard" => Ok(json!(arboard::Clipboard::new()
            .and_then(|mut c| c.get_text())
            .unwrap_or_default()
            .chars()
            .take(16000)
            .collect::<String>())),
        "game:publish" => {
            let mut value = arg.clone();
            if append(root, arg).is_err() {
                value["error"] = json!("recordWriteFailed");
            }
            *SNAPSHOT.lock().map_err(err)? = value.clone();
            app.emit("game:changed", [value]).map_err(err)?;
            Ok(Value::Null)
        }
        "game:sources" => tokio::task::spawn_blocking(screen::sources)
            .await
            .map_err(err)?
            .map(|v| {
                json!(v
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter(|s| s["kind"] == "window")
                    .collect::<Vec<_>>())
            }),
        "game:choose-unity-directory" => Ok(json!(app
            .dialog()
            .file()
            .blocking_pick_folder()
            .and_then(|p| p.into_path().ok()))),
        "game:inspect-unity-directory"
        | "game:unity-snapshot"
        | "game:unity-prepare"
        | "game:unity-restore"
        | "game:unity-connect"
        | "game:unity-control"
        | "game:unity-result" => unity::handle(app, ch, arg).await,
        _ => hook::handle(app, ch, arg).await,
    }
}
