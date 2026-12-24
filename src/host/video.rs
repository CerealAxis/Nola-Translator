mod media_task;

use crate::Reply;
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs::{self, File},
    io::{self, Write},
    path::{Path, PathBuf},
    sync::{LazyLock, Mutex},
    time::{Instant, SystemTime},
};
use tauri::{
    ipc::{InvokeBody, Request},
    AppHandle, Emitter, WebviewWindow,
};
use tauri_plugin_dialog::DialogExt;
use tempfile::NamedTempFile;
use uuid::Uuid;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn valid_hash(key: &str) -> bool {
    key.len() == 64 && key.bytes().all(|b| b.is_ascii_hexdigit())
}
fn key(value: &Value) -> Result<&str, String> {
    value
        .as_str()
        .filter(|s| valid_hash(s))
        .ok_or_else(|| "VIDEO_INPUT".into())
}
fn fingerprint(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(err)?;
    let mut sha = Sha256::new();
    io::copy(&mut file, &mut sha).map_err(err)?;
    Ok(format!("{:x}", sha.finalize()))
}
fn video_ext(path: &Path) -> Option<String> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    matches!(
        ext.as_str(),
        "mp4" | "m4v" | "mkv" | "mov" | "avi" | "webm" | "flv" | "mpeg" | "mpg" | "ts" | "wmv"
    )
    .then_some(ext)
}
struct Upload {
    file: NamedTempFile,
    ext: String,
    recording: bool,
    remaining: u64,
    digest: Sha256,
    updated: Instant,
}
#[derive(Clone)]
struct Source {
    path: PathBuf,
    stamp: Option<SystemTime>,
    token: String,
}
#[derive(Default)]
struct Library {
    sources: HashMap<String, Source>,
    folders: HashSet<PathBuf>,
    uploads: HashMap<String, Upload>,
}
static LIBRARY: LazyLock<Mutex<Library>> = LazyLock::new(Default::default);

pub fn media(token: &str) -> Option<PathBuf> {
    let library = LIBRARY.lock().ok()?;
    let entry = library
        .sources
        .values()
        .find(|s| s.token == token && s.stamp.is_some())?;
    (entry.path.metadata().ok()?.modified().ok() == entry.stamp).then(|| entry.path.clone())
}

fn source(hash: &str) -> Result<Source, String> {
    let mut entry = LIBRARY
        .lock()
        .map_err(err)?
        .sources
        .get(hash)
        .cloned()
        .ok_or("VIDEO_MEDIA")?;
    let stamp = entry
        .path
        .metadata()
        .and_then(|m| m.modified())
        .map_err(|_| "VIDEO_MEDIA")?;
    if entry.stamp != Some(stamp) {
        if fingerprint(&entry.path)? != hash
            || entry
                .path
                .metadata()
                .and_then(|m| m.modified())
                .map_err(err)?
                != stamp
        {
            return Err("VIDEO_MEDIA".into());
        }
        entry.token = Uuid::new_v4().to_string();
        entry.stamp = Some(stamp);
        LIBRARY
            .lock()
            .map_err(err)?
            .sources
            .insert(hash.into(), entry.clone());
    }
    Ok(entry)
}

#[tauri::command]
pub async fn video_stage(window: WebviewWindow, request: Request<'_>) -> Result<(), String> {
    if window.label() != "main" {
        return Err("INVALID_SENDER".into());
    }
    let _data = crate::data::access()?;
    let token = request
        .headers()
        .get("x-upload")
        .and_then(|v| v.to_str().ok())
        .ok_or("VIDEO_INPUT")?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("VIDEO_INPUT".into());
    };
    let mut library = LIBRARY.lock().map_err(err)?;
    let upload = library.uploads.get_mut(token).ok_or("VIDEO_INPUT")?;
    upload.remaining = upload
        .remaining
        .checked_sub(bytes.len() as u64)
        .ok_or("VIDEO_INPUT")?;
    upload.file.write_all(bytes).map_err(err)?;
    upload.digest.update(bytes);
    upload.updated = Instant::now();
    Ok(())
}
fn upload(root: &Path, channel: &str, a: &Value) -> Reply {
    let dir = root.join("video-projects/media");
    if channel == "video:import" {
        let name = Path::new(a["name"].as_str().ok_or("VIDEO_INPUT")?);
        let recording = a["recording"] == true;
        let ext = if recording {
            name.extension()
                .and_then(|ext| ext.to_str())
                .map(str::to_ascii_lowercase)
                .filter(|ext| {
                    matches!(
                        ext.as_str(),
                        "mp3"
                            | "wav"
                            | "m4a"
                            | "aac"
                            | "flac"
                            | "ogg"
                            | "opus"
                            | "wma"
                            | "aiff"
                            | "webm"
                            | "amr"
                    )
                })
        } else {
            video_ext(name)
        }
        .ok_or("VIDEO_INPUT")?;
        let remaining = a["size"].as_u64().filter(|n| *n > 0).ok_or("VIDEO_INPUT")?;
        fs::create_dir_all(&dir).map_err(err)?;
        let file = NamedTempFile::new_in(&dir).map_err(err)?;
        let token = Uuid::new_v4().to_string();
        let mut library = LIBRARY.lock().map_err(err)?;
        library
            .uploads
            .retain(|_, upload| upload.updated.elapsed().as_secs() < 3600);
        library.uploads.insert(
            token.clone(),
            Upload {
                file,
                ext,
                recording,
                remaining,
                digest: Sha256::new(),
                updated: Instant::now(),
            },
        );
        return Ok(json!(token));
    }
    let item = LIBRARY
        .lock()
        .map_err(err)?
        .uploads
        .remove(a.as_str().ok_or("VIDEO_INPUT")?);
    if channel == "video:discard" {
        return Ok(Value::Null);
    }
    let upload = item
        .filter(|u| !u.recording && u.remaining == 0)
        .ok_or("VIDEO_INPUT")?;
    let hash = format!("{:x}", upload.digest.finalize());
    let path = dir.join(format!("{}.{}", hash, upload.ext));
    upload.file.as_file().sync_all().map_err(err)?;
    if !path.exists() || fingerprint(&path)? != hash {
        upload.file.persist(&path).map_err(err)?;
    }
    let stamp = path.metadata().and_then(|m| m.modified()).ok();
    LIBRARY.lock().map_err(err)?.sources.insert(
        hash.clone(),
        Source {
            path,
            stamp,
            token: Uuid::new_v4().to_string(),
        },
    );
    Ok(json!(hash))
}

fn take_recording_upload(token: &str) -> Result<NamedTempFile, String> {
    let mut library = LIBRARY.lock().map_err(err)?;
    if !library
        .uploads
        .get(token)
        .is_some_and(|item| item.recording && item.remaining == 0)
    {
        return Err("VIDEO_INPUT".into());
    }
    Ok(library.uploads.remove(token).ok_or("VIDEO_INPUT")?.file)
}

fn database(root: &Path) -> Result<Connection, String> {
    let dir = root.join("video-projects");
    fs::create_dir_all(&dir).map_err(err)?;
    let db = Connection::open(dir.join("projects.sqlite3")).map_err(err)?;
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, body TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS memory (key TEXT PRIMARY KEY, body TEXT NOT NULL)",
    )
    .map_err(err)?;
    Ok(db)
}
fn rows(db: &Connection, query: &str) -> Reply {
    let mut stmt = db.prepare(query).map_err(err)?;
    let rows = stmt
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(err)?;
    let mut result = Vec::new();
    for row in rows {
        result.push(serde_json::from_str::<Value>(&row.map_err(err)?).map_err(err)?)
    }
    Ok(Value::Array(result))
}

fn media_filename<'a>(hash: &str, saved: &'a str) -> Option<&'a str> {
    let filename = saved.rsplit(['/', '\\']).next()?;
    let path = Path::new(filename);
    video_ext(path).filter(|_| path.file_stem().and_then(|name| name.to_str()) == Some(hash))?;
    Some(filename)
}

#[cfg(test)]
#[test]
fn video_media_filename_accepts_legacy_and_relative_paths() {
    let hash = "a".repeat(64);
    let filename = format!("{hash}.mp4");
    for saved in [
        format!(r"C:\Old Nola\video-projects\media\{filename}"),
        format!("/old/nola/video-projects/media/{filename}"),
        format!("media/{filename}"),
    ] {
        assert_eq!(media_filename(&hash, &saved), Some(filename.as_str()));
    }
    assert_eq!(media_filename(&hash, "media/unrelated.mp4"), None);
}

fn projects(root: &Path) -> Reply {
    let db = database(root)?;
    let mut data = rows(&db, "SELECT body FROM projects ORDER BY rowid")?;
    let mut library = LIBRARY.lock().map_err(err)?;
    for item in data.as_array_mut().unwrap() {
        if let (Some(hash), Some(path)) = (
            item["hash"].as_str().filter(|s| valid_hash(s)),
            item["path"].as_str(),
        ) {
            if let Some(filename) = media_filename(hash, path) {
                library
                    .sources
                    .entry(hash.into())
                    .or_insert_with(|| Source {
                        path: root.join("video-projects/media").join(filename),
                        stamp: None,
                        token: Uuid::new_v4().to_string(),
                    });
            }
        }
        if let Some(object) = item.as_object_mut() {
            object.remove("path");
        }
    }
    Ok(data)
}
fn save(app: &AppHandle, root: &Path, a: &Value, changes: &Value) -> Reply {
    let mut entry = a.clone();
    let object = entry.as_object_mut().ok_or("VIDEO_INPUT")?;
    object.remove("path");
    if !a["hash"].is_null() {
        let library = LIBRARY.lock().map_err(err)?;
        let hash = key(&a["hash"])?;
        let source = library.sources.get(hash).ok_or("VIDEO_MEDIA")?;
        let path = source.path.strip_prefix(root.join("video-projects")).map_err(err)?;
        object.insert("path".into(), json!(path));
    }
    let id = a["project"]["id"].as_str().ok_or("VIDEO_INPUT")?;
    Uuid::parse_str(id).map_err(err)?;
    database(root)?
        .execute(
            "INSERT OR REPLACE INTO projects VALUES (?,?)",
            params![id, entry.to_string()],
        )
        .map_err(err)?;
    app.emit("video:jobs", json!([changes])).map_err(err)?;
    Ok(Value::Null)
}
fn cache(root: &Path, k: &Value, text: &Value) -> Reply {
    let k = key(k)?;
    let dir = root.join("cache/video");
    let path = dir.join(format!("{k}.json"));
    if let Some(text) = text.as_str() {
        let checksum = hash(json!([k, text]).to_string().as_bytes());
        fs::create_dir_all(&dir).map_err(err)?;
        let mut file = NamedTempFile::new_in(dir).map_err(err)?;
        serde_json::to_writer(&mut file, &json!({"text":text,"checksum":checksum})).map_err(err)?;
        file.persist(path).map_err(err)?;
    } else {
        let data = crate::read_json(&path);
        if let Some(text) = data["text"].as_str() {
            if data["checksum"] == hash(json!([k, text]).to_string().as_bytes()) {
                return Ok(json!(text));
            }
        }
    }
    Ok(Value::Null)
}
fn encoded(text: &str, encoding: &str) -> Result<Vec<u8>, String> {
    match encoding {
        "utf-16le" => Ok(text.encode_utf16().flat_map(u16::to_le_bytes).collect()),
        "utf-16be" => Ok(text.encode_utf16().flat_map(u16::to_be_bytes).collect()),
        "utf-8" => Ok(text.as_bytes().to_vec()),
        "gbk" | "shift_jis" => {
            let codec =
                encoding_rs::Encoding::for_label(encoding.as_bytes()).ok_or("VIDEO_ENCODING")?;
            let (data, _, loss) = codec.encode(text);
            if loss || codec.decode_without_bom_handling(&data).0 != text {
                return Err("VIDEO_ENCODING".into());
            }
            Ok(data.into_owned())
        }
        _ => Err("VIDEO_ENCODING".into()),
    }
}
fn folder(a: &Value) -> Result<PathBuf, String> {
    let path = PathBuf::from(a.as_str().ok_or("VIDEO_FOLDER")?);
    if !LIBRARY.lock().map_err(err)?.folders.contains(&path) {
        return Err("VIDEO_FOLDER".into());
    }
    Ok(path)
}
fn publish(temp: &Path, folder: &Path, name: &str, video: bool) -> Result<PathBuf, String> {
    if name.contains(['/', '\\', ':', '\0']) || name.len() > 512 {
        return Err("VIDEO_WRITE".into());
    }
    let (stem, ext) = name.rsplit_once('.').ok_or("VIDEO_WRITE")?;
    if !(if video {
        matches!(ext, "mp4" | "mkv" | "mov")
    } else {
        matches!(ext, "vtt" | "srt" | "ssa" | "ass" | "lrc" | "sbv" | "txt")
    }) {
        return Err("VIDEO_WRITE".into());
    }
    for i in 0..10000 {
        let file = if i == 0 {
            folder.join(name)
        } else {
            folder.join(format!("{stem} ({i}).{ext}"))
        };
        match fs::hard_link(temp, &file) {
            Ok(()) => return Ok(file),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(_) => {}
        }
        let mut input = File::open(temp).map_err(err)?;
        match File::create_new(&file) {
            Ok(mut output) => {
                if let Err(error) =
                    io::copy(&mut input, &mut output).and_then(|_| output.sync_all())
                {
                    drop(output);
                    let _ = fs::remove_file(&file);
                    return Err(err(error));
                }
                return Ok(file);
            }
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(err(e)),
        }
    }
    Err("VIDEO_WRITE".into())
}
fn subtitle(a: &Value) -> Reply {
    let dir = folder(&a["folder"])?;
    let name = a["name"].as_str().ok_or("VIDEO_WRITE")?;
    let bytes = encoded(
        a["text"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .ok_or("VIDEO_EMPTY_FILE")?,
        a["encoding"].as_str().ok_or("VIDEO_ENCODING")?,
    )?;
    let k = hash(json!([dir, name, hash(&bytes)]).to_string().as_bytes());
    if let Some(previous) = a["outputs"][&k].as_str().map(Path::new) {
        if previous.parent() == Some(&dir)
            && previous.is_file()
            && fs::read(previous).is_ok_and(|data| data == bytes)
        {
            return Ok(Value::Null);
        }
    }
    let mut temp = NamedTempFile::new_in(&dir).map_err(err)?;
    temp.write_all(&bytes).map_err(err)?;
    temp.as_file().sync_all().map_err(err)?;
    if fs::read(temp.path()).map_err(err)? != bytes {
        return Err("VIDEO_WRITE".into());
    }
    let file = publish(temp.path(), &dir, name, false)?;
    Ok(json!({"key":k,"file":file}))
}
pub async fn handle(app: &AppHandle, root: &Path, channel: &str, args: &[Value]) -> Reply {
    let a = args.first().unwrap_or(&Value::Null);
    let b = args.get(1).unwrap_or(&Value::Null);
    match channel {
        "video:import" | "video:complete" | "video:discard" => upload(root, channel, a),
        "video:list" => projects(root),
        "video:save" => save(app, root, a, b),
        "video:memory" => {
            let db = database(root)?;
            if !a.is_null() {
                let id = key(a)?;
                if b.is_null() {
                    db.execute("DELETE FROM memory WHERE key=?", [id])
                        .map_err(err)?;
                } else {
                    db.execute(
                        "INSERT OR REPLACE INTO memory VALUES (?,?)",
                        params![id, b.to_string()],
                    )
                    .map_err(err)?;
                }
            }
            rows(&db, "SELECT body FROM memory ORDER BY rowid")
        }
        "video:media" => Ok(json!(format!(
            "nola-audio://video/{}",
            source(key(a)?)?.token
        ))),
        "video:folder" => Ok(json!(app
            .dialog()
            .file()
            .blocking_pick_folder()
            .and_then(|p| p.into_path().ok())
            .map(|p| {
                LIBRARY.lock().unwrap().folders.insert(p.clone());
                p
            }))),
        "video:subtitle" => subtitle(a),
        "video:cache" => cache(root, a, b),
        "video:jobs" => {
            app.emit(channel, json!([a])).map_err(err)?;
            Ok(Value::Null)
        }
        _ => media_task::handle(app, root, channel, a, b).await,
    }
}
