//! Managed runtimes share the existing on-disk catalog, ownership records and Python interpreter.
mod catalog;
mod install;
pub(crate) use install::download_component;
mod legacy;
mod offline;

use crate::{engine, read_json, Desktop};
use serde_json::{json, Value};
use std::{
    path::{Path, PathBuf},
    sync::{LazyLock, Mutex, MutexGuard},
    time::Duration,
};
use tauri::{AppHandle, Manager};
use tokio::{process::Command, sync::watch};
use uuid::Uuid;

type Result<T = Value> = std::result::Result<T, String>;
pub fn selected(app: &AppHandle, dir: &Path, item: &Value, kind: &str) -> Option<PathBuf> {
    if item["status"] != "ready" {
        let (entry, path) = catalog::bundled_entry(app, kind)?;
        return (!dir.join(format!("bundled-{}.disabled", entry.id)).is_file()).then_some(path);
    }
    if item["managed"] == true {
        let entry = catalog::entry(item["id"].as_str()?).ok()?;
        let path = dir.join(&entry.id);
        return (entry.kind == kind && entry.owned(&path)).then_some(path);
    }
    if item["bundled"] == true {
        let id = item["id"].as_str()?;
        let (entry, path) = catalog::bundled_entry(app, kind)?;
        if entry.id == id && !dir.join(format!("bundled-{id}.disabled")).is_file() {
            return Some(path);
        }
    }
    if kind == "onnx" {
        return legacy::adopt(dir, item);
    }
    let path = PathBuf::from(item["path"].as_str()?);
    catalog::external(kind)
        .into_iter()
        .find(|p| p == &path && p.is_dir())
}

pub fn directory(root: &Path) -> PathBuf {
    let base = root.join("runtimes");
    if cfg!(windows) {
        base
    } else {
        base.join(catalog::target())
    }
}

fn command(path: impl AsRef<std::ffi::OsStr>) -> Command {
    let mut cmd = Command::new(path);
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    cmd.kill_on_drop(true);
    cmd
}

fn python(app: &AppHandle) -> Command {
    let mut cmd = command(engine::python(app));
    cmd.args(["-I", "-B", "-X", "utf8", "-u"]);
    cmd
}

async fn run(cmd: &mut Command, seconds: u64) -> Result<String> {
    let out = tokio::time::timeout(Duration::from_secs(seconds), cmd.output())
        .await
        .map_err(|_| "requestTimeout")?
        .map_err(err)?;
    if !out.status.success() {
        let reason = String::from_utf8_lossy(&out.stderr);
        return Err(reason
            .lines()
            .rev()
            .find(|l| !l.trim().is_empty())
            .unwrap_or("failed")
            .chars()
            .take(1024)
            .collect());
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_owned())
}

fn err(e: impl ToString) -> String {
    e.to_string()
}
fn network(app: &AppHandle) -> Value {
    read_json(&app.state::<Desktop>().root.join("settings.json"))["network"].take()
}

pub(crate) fn bundle_dir(app: &AppHandle) -> Option<PathBuf> {
    let dir = app.path().resource_dir().ok()?.join("runtime-bundle");
    let manifest = read_json(&dir.join("manifest.json"));
    (manifest["target"] == catalog::target()).then_some(dir)
}

pub(crate) fn bundled_audio(app: &AppHandle) -> Option<(PathBuf, Value)> {
    let root = bundle_dir(app)?;
    let profiles: Value = serde_json::from_str(include_str!("../shared/runtime-bundle.json")).ok()?;
    let audio = profiles[catalog::target()]["audio"].clone();
    let path = root.join("audio").join(audio["name"].as_str()?);
    path.is_file().then_some((path, audio))
}

pub(crate) async fn verify_bundled_audio(path: &Path, audio: &Value) -> Result<()> {
    let metadata = path.symlink_metadata().map_err(err)?;
    if !metadata.is_file() || crate::data::linked(&metadata)
        || Some(metadata.len()) != audio["bytes"].as_u64()
        || install::digest(path).await?["sha256"] != audio["sha256"]
    {
        return Err("virtualCableInstallFailed".into());
    }
    Ok(())
}

#[derive(Default)]
struct State {
    snapshot: Value,
    operation: Value,
    downloads: Vec<Value>,
    last_error: Option<String>,
    cancel: Option<watch::Sender<bool>>,
    offline: offline::State,
}

static STATE: LazyLock<Mutex<State>> = LazyLock::new(Default::default);
fn state() -> MutexGuard<'static, State> {
    STATE.lock().unwrap_or_else(|error| error.into_inner())
}
static PROBE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn begin() -> Result<watch::Receiver<bool>> {
    let mut s = state();
    if s.cancel.is_some() {
        return Err("busy".into());
    }
    let (tx, rx) = watch::channel(false);
    s.cancel = Some(tx);
    Ok(rx)
}

fn progress(phase: &str, current: u64, total: u64, detail: &str) {
    let mut s = state();
    if !s.operation.is_null() {
        s.operation["phase"] = json!(phase);
        s.operation["bytes"] = json!(current);
        s.operation["totalBytes"] = json!(total);
        s.operation["detail"] = json!(detail);
    } else {
        s.offline.task = json!({"state":"running","phase":phase,"current":current,"total":total,
            "unit":"bytes","detail":detail});
    }
}

fn write_selection(dir: &Path, local: &Value) -> Result<()> {
    std::fs::create_dir_all(dir).map_err(err)?;
    let mut out = tempfile::NamedTempFile::new_in(dir).map_err(err)?;
    serde_json::to_writer(&mut out, local).map_err(err)?;
    out.persist(dir.join("current-components.json"))
        .map_err(err)?;
    state().snapshot = Value::Null;
    Ok(())
}

async fn snapshot(app: &AppHandle, dir: &Path, refresh: bool) -> Result {
    let _probe = PROBE.lock().await;
    if refresh || state().snapshot["directory"].as_str() != dir.to_str() {
        if state().cancel.is_none() {
            catalog::recover(dir)?;
        }
        let current = read_json(&dir.join("current-components.json"));
        legacy::adopt(dir, &current["onnx"]);
        let snapshot = catalog::inspect(app, dir, &current).await?;
        if snapshot["python"]["ready"] == true
            && snapshot["local"] != current
            && state().cancel.is_none()
        {
            write_selection(dir, &snapshot["local"])?;
        }
        state().snapshot = snapshot;
    }
    let s = state();
    let mut snapshot = s.snapshot.clone();
    if let Some(root) = bundle_dir(app) {
        let manifest = read_json(&root.join("manifest.json"));
        snapshot["bundled"] = json!({
            "runtimes":manifest["runtimes"], "components":manifest["components"],
            "audio":bundled_audio(app).is_some()
        });
    }
    snapshot["operation"] = s.operation.clone();
    snapshot["downloads"] = json!(s.downloads);
    snapshot["lastError"] = json!(s.last_error);
    Ok(snapshot)
}

async fn change(app: &AppHandle, dir: &Path, channel: &str, args: &[Value]) -> Result {
    let key = args
        .first()
        .and_then(Value::as_str)
        .ok_or("INVALID_ARGUMENT")?;
    let snapshot = snapshot(app, dir, false).await?;
    let uninstall = channel == "runtime:uninstall";
    let id = if uninstall {
        snapshot["local"][key]["id"]
            .as_str()
            .ok_or("INVALID_ARGUMENT")?
    } else {
        key
    };
    let entry = catalog::entry(id)?;
    if uninstall && entry.kind != key {
        return Err("INVALID_ARGUMENT".into());
    }
    if !uninstall && snapshot["python"]["ready"] != true {
        return Err("engineNotInstalled".into());
    }
    let mut cancelled = begin()?;
    {
        let mut s = state();
        let now = chrono::Utc::now().timestamp_millis();
        s.last_error = None;
        s.operation = json!({"id":id,"phase":"prepare","startedAt":now,"bytes":0,"totalBytes":0});
        s.downloads.retain(|d| d["id"] != id);
        s.downloads.insert(
            0,
            json!({"id":id,"startedAt":now,"state":"running","output":""}),
        );
        s.downloads.truncate(32);
    }
    let result = tokio::select! {
        _=cancelled.changed()=>Err("cancelled".into()),
        value=async {
            if uninstall {
                install::remove(dir,entry,&snapshot["local"])
            } else {
                install::install(app,dir,entry,args.get(1)==Some(&Value::Bool(true)),None).await
            }
        }=>value,
    };
    let result = match result {
        Ok(()) => engine::restart(app).await,
        Err(error) => Err(error),
    };
    {
        let mut s = state();
        s.cancel = None;
        s.operation = Value::Null;
        s.downloads[0]["state"] = json!(match &result {
            Ok(()) => "completed",
            Err(message) if message == "cancelled" => "cancelled",
            _ => "failed",
        });
        if let Err(message) = &result {
            s.downloads[0]["output"] = json!(message);
            if message != "cancelled" {
                s.last_error = Some(message.clone());
            }
        }
    }
    result?;
    Ok(Value::Null)
}

pub async fn handle(app: &AppHandle, root: &Path, channel: &str, args: &[Value]) -> Result {
    let dir = directory(root);
    match channel {
        "runtime:list" => snapshot(app, &dir, false).await,
        "runtime:prepare" => {
            if state().cancel.is_some() {
                return Err("busy".into());
            }
            let last = read_json(&dir.join("current-components.json"));
            let result = snapshot(app, &dir, true).await?;
            if last != result["local"] {
                engine::restart(app).await?;
            }
            Ok(result)
        }
        "runtime:install" | "runtime:uninstall" => change(app, &dir, channel, args).await,
        "runtime:cancel" | "offline:cancel" => {
            if let Some(tx) = &state().cancel {
                let _ = tx.send(true);
            }
            Ok(Value::Null)
        }
        _ => offline::handle(app, root, channel, args).await,
    }
}
