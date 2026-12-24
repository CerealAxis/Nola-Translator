mod meetings;
pub(crate) use meetings::{begin_meeting_search, search_meetings};
pub use meetings::{
    abandon, begin_realtime_session, begin_session, finish, record, recording_path,
    recover_meetings, save_imported_recording, waveform,
};

use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs::{self, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

type Reply = Result<Value, String>;
const INVALID: &str = "INVALID_ARGUMENT";
const LARGE: usize = 40 * 1024 * 1024;
const TEXT_LIMIT: usize = 8 * 1024 * 1024;

// Prevent lost updates between WebViews. Captures are session-scoped and never persisted.
static CAPTURES: Mutex<Option<(PathBuf, Value)>> = Mutex::new(None);
static DOCUMENTS: Mutex<()> = Mutex::new(());

fn message(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn string(value: &Value) -> Result<&str, String> {
    value.as_str().ok_or_else(|| INVALID.to_string())
}

fn arg(args: &[Value], index: usize) -> Result<&Value, String> {
    args.get(index).ok_or_else(|| INVALID.to_string())
}

fn regular(path: &Path) -> io::Result<fs::File> {
    if !fs::symlink_metadata(path)?.is_file() {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, INVALID));
    }
    fs::File::open(path)
}

fn read(path: &Path, limit: usize) -> Reply {
    let mut bytes = Vec::new();
    match regular(path) {
        Ok(file) => file
            .take(limit as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(message)?,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Value::Null),
        Err(error) => return Err(message(error)),
    };
    if bytes.len() > limit {
        return Err(if limit == TEXT_LIMIT {
            "textProcessingTooLarge"
        } else {
            "capReached"
        }
        .to_string());
    }
    serde_json::from_slice(&bytes).map_err(message)
}

fn create(path: &Path) -> io::Result<fs::File> {
    let mut options = OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)
}

fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path.parent().ok_or(INVALID)?;
    fs::create_dir_all(parent).map_err(message)?;
    let tmp = parent.join(format!(".{}.tmp", Uuid::new_v4()));
    let mut file = create(&tmp).map_err(message)?;
    let result = file.write_all(bytes).and_then(|_| file.sync_all());
    drop(file);
    result
        .and_then(|_| fs::rename(&tmp, path))
        .map_err(|error| {
            let _ = fs::remove_file(tmp);
            message(error)
        })
}

fn write(path: &Path, value: &Value, limit: usize) -> Result<(), String> {
    let bytes = serde_json::to_vec(value).map_err(message)?;
    if bytes.len() > limit {
        return Err(if limit == TEXT_LIMIT {
            "textProcessingTooLarge"
        } else {
            "capReached"
        }
        .to_string());
    }
    atomic_write(path, &bytes)
}

const CONTEXT_MIGRATED: &str = "contextDefault8192Applied";

pub(crate) fn startup_settings(root: &Path) -> Reply {
    let path = root.join("settings.json");
    let mut value = crate::read_json(&path);
    if value[CONTEXT_MIGRATED] == true || value["version"].as_u64().unwrap_or_default() > 3 {
        return Ok(value);
    }
    let Some(compute) = value.get_mut("compute").and_then(Value::as_object_mut) else {
        return Ok(value);
    };
    let mut changed = false;
    if compute.get("contextSize").and_then(Value::as_u64) == Some(2048) {
        compute.insert("contextSize".into(), json!(8192));
        changed = true;
    }
    if let Some(loaders) = compute
        .get_mut("translationLimits")
        .and_then(Value::as_object_mut)
    {
        for limits in loaders.values_mut() {
            if limits["contextSize"] == 2048 {
                limits["contextSize"] = json!(8192);
                changed = true;
            }
        }
    }
    if changed {
        value[CONTEXT_MIGRATED] = json!(true);
        write(&path, &value, LARGE)?;
    }
    Ok(value)
}

fn settings(app: &AppHandle, root: &Path, args: &[Value], save: bool) -> Reply {
    let path = root.join("settings.json");
    let mut captures = CAPTURES.lock().map_err(message)?;
    let scoped = captures
        .as_ref()
        .filter(|(directory, _)| directory == root)
        .map(|(_, value)| value);
    let old = read(&path, LARGE)?;
    if old["version"].as_u64().unwrap_or_default() > 3 {
        return Err("Settings require a newer Nola version".into());
    }
    let hash = Sha256::digest(serde_json::to_vec(&(&old, scoped)).map_err(message)?);
    let version = format!("{hash:x}");
    if !save {
        return Ok(json!({"value": old, "version": version, "videoCaptions": scoped}));
    }
    if string(arg(args, 1)?)? != version {
        return Err("conflict".into());
    }
    let next = arg(args, 0)?;
    if next["version"] != 3
        || ![
            "synthesis",
            "videoCaptions",
            "recognition",
            "translation",
            "appearance",
            "modelGateway",
            "network",
            "storagePolicy",
            "overlay",
            "recording",
            "compute",
        ]
        .iter()
        .all(|key| next[*key].is_object())
        || !matches!(
            next["uiLanguage"].as_str(),
            Some("auto" | "en" | "ja" | "ko" | "zh-CN" | "zh-TW" | "zh-HK")
        )
        || !matches!(next["closeBehavior"].as_str(), Some("tray" | "quit"))
        || next["modelStoragePath"].as_str().unwrap_or("")
            != old["modelStoragePath"]
                .as_str()
                .filter(|p| Path::new(p).is_absolute())
                .unwrap_or("")
        || next["browserConnection"]["enabled"].as_bool()
            != Some(
                old["browserConnection"]["enabled"]
                    .as_bool()
                    .unwrap_or(true),
            )
    {
        return Err(INVALID.into());
    }
    let mut saved = next.clone();
    // A later manual choice of 2048 must survive restarts, including on fresh installs.
    saved[CONTEXT_MIGRATED] = json!(true);
    saved
        .as_object_mut()
        .ok_or(INVALID)?
        .remove("videoCaptions");
    saved["synthesis"]
        .as_object_mut()
        .ok_or(INVALID)?
        .remove("voice");
    write(&path, &saved, LARGE)?;
    if old["compute"] != saved["compute"] {
        crate::engine::COMPUTE_REVISION.fetch_add(1, std::sync::atomic::Ordering::Release);
    }
    *captures = Some((root.to_owned(), next["videoCaptions"].clone()));
    app.emit("settings:changed", [next]).map_err(message)?;
    Ok(next.clone())
}

fn library(app: &AppHandle, root: &Path, channel: &str, args: &[Value]) -> Reply {
    let _guard = DOCUMENTS.lock().map_err(message)?;
    let glossary = channel.starts_with("glossary:");
    let kind = if glossary { "glossary" } else { "word-rules" };
    let path = root.join(format!("{kind}.json"));
    let current = read(&path, LARGE)?;
    if channel.ends_with(":snapshot") {
        return Ok(current);
    }
    let raw = string(arg(args, 0)?)?;
    let request: Value = serde_json::from_str(raw).map_err(message)?;
    let id = string(&request["operationId"])?;
    Uuid::parse_str(id).map_err(message)?;
    let mut operations = current["operations"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    if let Some(last) = operations.iter().find(|operation| operation["id"] == id) {
        return if last["request"] == raw {
            Ok(current["document"].clone())
        } else {
            Err("conflict".into())
        };
    }
    let revision = if current.is_null() {
        0
    } else {
        current["document"]["revision"].as_u64().ok_or(INVALID)?
    };
    let next = arg(args, 1)?;
    if request["expectedRevision"] != revision
        || next["revision"] != revision.checked_add(1).ok_or(INVALID)?
    {
        return Err("conflict".into());
    }
    if next["schemaVersion"] != 1
        || !next["matchingRevision"].is_u64()
        || !next["libraries"].is_array()
    {
        return Err(INVALID.into());
    }
    if operations.len() >= 100 {
        operations.drain(..operations.len() - 99);
    }
    operations.push(json!({"id":id, "request":raw}));
    let mut saved = json!({"separateMeetingScope":true, "document":next, "operations":operations});
    if glossary {
        let deleted = arg(args, 2)?;
        for key in deleted.as_array().ok_or(INVALID)? {
            Uuid::parse_str(string(key)?).map_err(message)?;
        }
        saved["deletedGameLibraries"] = deleted.clone();
        saved["mapNotesAdded"] = true.into();
        if current["gameGlossariesAdded"] == true {
            match create(&root.join("glossary.json.pre-sync.bak")) {
                Ok(mut backup) => {
                    io::copy(&mut regular(&path).map_err(message)?, &mut backup)
                        .map_err(message)?;
                    backup.sync_all().map_err(message)?;
                }
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => (),
                Err(e) => return Err(message(e)),
            }
        }
    }
    write(&path, &saved, LARGE)?;
    let event = json!({"revision": next["revision"], "matchingRevision":next["matchingRevision"]});
    app.emit(&format!("{kind}:changed"), [event])
        .map_err(message)?;
    Ok(next.clone())
}

fn text_settings(app: &AppHandle, root: &Path, args: &[Value], save: bool) -> Reply {
    let _guard = DOCUMENTS.lock().map_err(message)?;
    let path = root.join("text-processing.json");
    let current = read(&path, TEXT_LIMIT)?;
    if !save {
        return Ok(current);
    }
    let next = arg(args, 0)?;
    if !next["values"].is_object() {
        return Err(INVALID.into());
    }
    let revision = if current.is_null() {
        0
    } else {
        current["revision"].as_u64().ok_or(INVALID)?
    };
    if next["revision"] != revision.checked_add(1).ok_or(INVALID)? {
        return Err("conflict".into());
    }
    write(&path, next, TEXT_LIMIT)?;
    app.emit("text-processing:changed", [next])
        .map_err(message)?;
    Ok(next.clone())
}

pub async fn vndb(id: &str) -> Reply {
    if !(2..=11).contains(&id.len())
        || !id.starts_with('v')
        || !id[1..].bytes().all(|b| b.is_ascii_digit())
    {
        return Err("vndb".into());
    }
    let client = reqwest::Client::new();
    let mut seen = HashSet::new();
    let mut result = Vec::new();
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(12);
    for page in 1..=100 {
        let body: Value = client.post("https://api.vndb.org/kana/character")
      .timeout(deadline.checked_duration_since(std::time::Instant::now()).ok_or("vndb")?)
      .json(&json!({"filters":["vn","=",["id","=",id]],"fields":"name,original,aliases","results":100,"page":page}))
      .send().await.and_then(|response| response.error_for_status()).map_err(|_| "vndb")?
      .json().await.map_err(|_| "vndb")?;
        for row in body["results"].as_array().ok_or("vndb")? {
            let name = row["name"].as_str().ok_or("vndb")?;
            if name.is_empty() || name.encode_utf16().count() > 200 {
                continue;
            }
            for value in
                std::iter::once(&row["original"]).chain(row["aliases"].as_array().ok_or("vndb")?)
            {
                let Some(original) = value.as_str() else {
                    continue;
                };
                if !original.trim().is_empty()
                    && original != name
                    && original.encode_utf16().count() <= 200
                    && seen.insert(original.to_string())
                {
                    result.push(json!({"original":original,"name":name}));
                    if result.len() == 10000 {
                        return Ok(Value::Array(result));
                    }
                }
            }
        }
        if body["more"] == false {
            return Ok(Value::Array(result));
        }
    }
    Err("vndb".into())
}

pub fn handle(app: &AppHandle, root: &Path, channel: &str, args: &[Value]) -> Option<Reply> {
    Some(match channel {
        "app:get-settings" | "app:update-settings" => {
            settings(app, root, args, channel == "app:update-settings")
        }
        "glossary:snapshot" | "glossary:command" | "word-rules:snapshot" | "word-rules:command" => {
            library(app, root, channel, args)
        }
        "text-processing:snapshot" | "text-processing:save" => {
            text_settings(app, root, args, channel == "text-processing:save")
        }
        "meeting:list"
        | "meeting:get"
        | "meeting:read"
        | "meeting:conversation"
        | "meeting:edit"
        | "meeting:rename"
        | "meeting:replace-transcript"
        | "meeting:set-minutes"
        | "meeting:set-notes"
        | "meeting:delete"
        | "meeting:audio-url"
        | "meeting:export" => meetings::handle(app, root, channel, args),
        _ => return None,
    })
}
