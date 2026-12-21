use crate::{engine, read_json, settings, system, Desktop, Reply};
use base64::{engine::general_purpose::STANDARD, Engine};
use ring::{
    aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM},
    rand::{SecureRandom, SystemRandom},
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;

type Result<T> = std::result::Result<T, String>;
const INVALID: &str = "DATA_BACKUP_INVALID";
const STATE: &str = "desktop-data-state.json";
const ENTRIES: &[(&str, &str)] = &[
    ("settings.json", "configuration"),
    ("screen-translation.json", "configuration"),
    ("glossary.json", "configuration"),
    ("word-rules.json", "configuration"),
    ("text-processing.json", "configuration"),
    ("game-translation.json", "configuration"),
    ("workspace-window.json", "configuration"),
    ("history.jsonl", "content"),
    ("meetings", "content"),
    ("video-projects", "content"),
    ("comics", "content"),
    ("local-call", "content"),
    ("voices.sqlite3", "content"),
    ("voices", "audio"),
    ("credentials.json", "credentials"),
    ("session-journal", "runtime"),
    ("models", "models"),
    ("runtimes", "models"),
    ("cache", "cache"),
    ("logs", "logs"),
];
static DATA_ACCESS: tokio::sync::RwLock<()> = tokio::sync::RwLock::const_new(());
// A mutation can wait for readers while still rejecting a second mutation.
static DATA_MUTATION: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
pub(crate) fn durable(path: &Path, data: &Value) -> Result<()> {
    let dir = path.parent().ok_or(INVALID)?;
    fs::create_dir_all(dir).map_err(err)?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(err)?;
    tmp.write_all(&serde_json::to_vec(data).map_err(err)?)
        .map_err(err)?;
    tmp.as_file().sync_all().map_err(err)?;
    tmp.persist(path).map_err(err)?;
    Ok(())
}
fn allowed(name: &str) -> bool {
    name == "vault.json"
        || ENTRIES.iter().any(|(key, kind)| {
            name == *key && !matches!(*kind, "credentials" | "runtime" | "cache" | "logs")
        })
}
fn linked(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        meta.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        meta.is_symlink()
    }
}
fn safe(root: &Path, relative: &str) -> Result<PathBuf> {
    if relative.len() > 4096 || !allowed(relative.split('/').next().unwrap_or("")) {
        return Err(INVALID.into());
    }
    let mut file = root.to_owned();
    for part in relative.split('/') {
        let stem = part.split('.').next().unwrap_or("").to_ascii_lowercase();
        if part.is_empty()
            || part.ends_with(['.', ' '])
            || part
                .chars()
                .any(|c| c.is_control() || "\\:<>\"|?*".contains(c))
            || matches!(stem.as_str(), "con" | "prn" | "aux" | "nul")
            || (stem.len() == 4
                && (stem.starts_with("com") || stem.starts_with("lpt"))
                && stem.as_bytes()[3].is_ascii_digit())
        {
            return Err(INVALID.into());
        }
        file.push(part);
        if linked(&fs::symlink_metadata(&file).map_err(err)?) {
            return Err("DATA_LINK_UNSUPPORTED".into());
        }
    }
    Ok(file)
}
fn collect(
    base: &Path,
    rel: &str,
    strict: bool,
    items: &mut Vec<(String, PathBuf, u64)>,
) -> Result<()> {
    let path = base.join(rel);
    let info = match fs::symlink_metadata(&path) {
        Ok(m) => m,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(err(e)),
    };
    if linked(&info) || (!info.is_dir() && !info.is_file()) {
        return if strict {
            Err("DATA_LINK_UNSUPPORTED".into())
        } else {
            Ok(())
        };
    }
    if info.is_file() {
        items.push((rel.to_string(), path, info.len()));
        return Ok(());
    }
    for child in fs::read_dir(path).map_err(err)? {
        let name = child
            .map_err(err)?
            .file_name()
            .into_string()
            .map_err(|_| INVALID)?;
        if rel == "models" && name == ".downloads" {
            continue;
        }
        collect(base, &format!("{rel}/{name}"), strict, items)?;
    }
    Ok(())
}
fn checksum(path: &Path) -> Result<String> {
    let mut h = Sha256::new();
    io::copy(&mut fs::File::open(path).map_err(err)?, &mut h).map_err(err)?;
    Ok(hex::encode(h.finalize()))
}
fn sqlite(path: &Path, destination: Option<&Path>) -> Result<()> {
    use rusqlite::{Connection, OpenFlags};
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(err)?;
    let status: String = db
        .query_row("PRAGMA quick_check", [], |row| row.get(0))
        .map_err(err)?;
    if status != "ok" {
        return Err(INVALID.into());
    }
    if let Some(to) = destination {
        db.backup("main", to, None).map_err(err)?
    }
    Ok(())
}
fn key(password: &str, salt: &[u8]) -> Result<LessSafeKey> {
    if salt.len() != 16 || password.len() > 4096 {
        return Err(INVALID.into());
    }
    let mut derived = [0; 32];
    let params = scrypt::Params::new(14, 8, 1, 32).map_err(err)?;
    scrypt::scrypt(password.as_bytes(), salt, &params, &mut derived).map_err(err)?;
    let cipher = UnboundKey::new(&AES_256_GCM, &derived).map_err(|_| INVALID);
    derived.fill(0);
    Ok(LessSafeKey::new(cipher?))
}
fn seal(password: &str, secrets: &BTreeMap<String, String>) -> Reply {
    let mut salt = [0; 16];
    let mut iv = [0; 12];
    let rng = SystemRandom::new();
    rng.fill(&mut salt).map_err(|_| INVALID)?;
    rng.fill(&mut iv).map_err(|_| INVALID)?;
    let mut bytes = serde_json::to_vec(secrets).map_err(err)?;
    let tag = key(password, &salt)?
        .seal_in_place_separate_tag(Nonce::assume_unique_for_key(iv), Aad::empty(), &mut bytes)
        .map_err(|_| INVALID)?;
    Ok(
        json!({"salt":hex::encode(salt),"iv":hex::encode(iv),"tag":hex::encode(tag.as_ref()),"data":STANDARD.encode(bytes)}),
    )
}
fn unseal(password: &str, v: &Value) -> Result<BTreeMap<String, String>> {
    let bytes = |k: &str| hex::decode(v[k].as_str().ok_or(INVALID)?).map_err(|_| INVALID);
    let mut buf = STANDARD
        .decode(v["data"].as_str().ok_or(INVALID)?)
        .map_err(err)?;
    let tag = bytes("tag")?;
    if tag.len() != 16 {
        return Err(INVALID.into());
    }
    buf.extend(tag);
    let iv = Nonce::try_assume_unique_for_key(&bytes("iv")?).map_err(|_| INVALID)?;
    let plain = key(password, &bytes("salt")?)?
        .open_in_place(iv, Aad::empty(), &mut buf)
        .map_err(|_| "DATA_PASSWORD_INVALID")?;
    let data = serde_json::from_slice(plain).map_err(err);
    buf.fill(0);
    data
}

fn transfer(app: &AppHandle, folder: &Path, action: &str, options: &Value) -> Reply {
    let ctx = app.state::<Desktop>();
    let (root, models) = (&ctx.root, &ctx.storage);
    let relocate = action == "choose";
    let restore = action == "restore";
    let parent = if restore {
        root.parent().ok_or(INVALID)?
    } else {
        folder
    };
    let source = if restore { folder } else { root.as_path() };
    if linked(&fs::symlink_metadata(source).map_err(err)?) {
        return Err(INVALID.into());
    }
    let selected = folder.canonicalize().map_err(err)?;
    if selected.starts_with(root.canonicalize().map_err(err)?)
        || models.canonicalize().is_ok_and(|m| selected.starts_with(m))
    {
        return Err("DATA_BACKUP_LOCATION".into());
    }
    let version = &app.package_info().version;
    let stage = tempfile::Builder::new()
        .prefix(".nola-transfer-")
        .tempdir_in(parent)
        .map_err(err)?;
    let mut entries = vec![];
    let mut expected = BTreeMap::new();
    let mut files = vec![];
    let mut secrets = None;
    let mut names = HashSet::new();
    if restore {
        let path = folder.join("manifest.json");
        let meta = fs::symlink_metadata(&path).map_err(err)?;
        if !meta.is_file() || linked(&meta) || meta.len() > 40 * 1024 * 1024 {
            return Err(INVALID.into());
        }
        let manifest = read_json(&path);
        if manifest["version"] != 1
            || semver::Version::parse(manifest["applicationVersion"].as_str().ok_or(INVALID)?)
                .map_err(err)?
                > *version
        {
            return Err(INVALID.into());
        }
        for item in manifest["files"]
            .as_array()
            .filter(|a| a.len() <= 200000)
            .ok_or(INVALID)?
        {
            let rel = item["path"].as_str().ok_or(INVALID)?;
            let source = safe(folder, rel)?;
            let size = item["size"].as_u64().ok_or(INVALID)?;
            if !source.is_file()
                || source.metadata().map_err(err)?.len() != size
                || !names.insert(rel.to_lowercase())
            {
                return Err(INVALID.into());
            }
            let hash = item["hash"].as_str().ok_or(INVALID)?.to_owned();
            if rel == "vault.json" {
                if size > 5000000 || checksum(&source)? != hash {
                    return Err(INVALID.into());
                }
                secrets = Some(unseal(
                    options.as_str().ok_or("DATA_PASSWORD_REQUIRED")?,
                    &read_json(&source),
                )?);
            } else {
                entries.push((rel.to_owned(), source, size));
                expected.insert(rel.to_owned(), hash);
            }
        }
        if manifest["credentials"] != secrets.is_some() {
            return Err(INVALID.into());
        }
    } else {
        for &(name, kind) in ENTRIES {
            if matches!(kind, "cache" | "logs" | "runtime")
                || kind == "credentials" && !relocate
                || kind == "models" && !relocate && options["models"] != true
            {
                continue;
            }
            collect(
                if kind == "models" { models } else { root },
                name,
                true,
                &mut entries,
            )?;
        }
        if !relocate {
            entries.retain(|(rel, _, _)| {
                !(rel.ends_with(".sqlite3-wal")
                    || rel.ends_with(".sqlite3-shm")
                    || options["audio"] != true
                        && rel.starts_with("meetings/")
                        && [".wav", ".mp3"]
                            .iter()
                            .any(|ext| rel.to_lowercase().ends_with(ext)))
            });
        }
        if entries.len() > 200000 {
            return Err(INVALID.into());
        }
    }
    let total = entries
        .iter()
        .try_fold(0u64, |n, (_, _, size)| n.checked_add(*size))
        .ok_or(INVALID)?;
    if fs2::available_space(parent).map_err(err)? < total.saturating_add(16 * 1024 * 1024) {
        return Err("DISK_SPACE_INSUFFICIENT".into());
    }
    let mut done = 0u64;
    for (rel, path, size) in entries {
        let to = stage.path().join(&rel);
        fs::create_dir_all(to.parent().ok_or(INVALID)?).map_err(err)?;
        let db = rel.ends_with(".sqlite3");
        if db && !restore {
            sqlite(&path, Some(&to))?
        } else {
            fs::copy(&path, &to).map_err(err)?;
        }
        let hash = checksum(&to)?;
        if restore {
            if expected.get(&rel) != Some(&hash) {
                return Err(INVALID.into());
            }
            if db {
                sqlite(&to, None)?
            }
        } else if !db && checksum(&path)? != hash {
            return Err("DATA_BACKUP_CHANGED".into());
        }
        files.push(json!({"path":rel,"hash":hash,"size":to.metadata().map_err(err)?.len()}));
        done += size;
        if relocate {
            let _ = app.emit(
                "app:data-migration-progress",
                json!([done.saturating_mul(100) / total.max(1)]),
            );
        }
    }
    let target = if action == "backup" {
        let vault = options["password"]
            .as_str()
            .filter(|_| root.join("credentials.json").exists());
        if let Some(password) = vault {
            if password.chars().count() < 12 {
                return Err("DATA_PASSWORD_REQUIRED".into());
            }
            let data = read_json(&root.join("credentials.json"));
            let mut values = BTreeMap::new();
            for k in data.as_object().ok_or(INVALID)?.keys() {
                if k == "session" || k.starts_with("plan:") {
                    continue;
                }
                values.insert(k.clone(), crate::auth::get(app, k)?);
            }
            let path = stage.path().join("vault.json");
            durable(&path, &seal(password, &values)?)?;
            files.push(json!({"path":"vault.json","size":path.metadata().map_err(err)?.len(),"hash":checksum(&path)?}));
        }
        durable(
            &stage.path().join("manifest.json"),
            &json!({"version":1,"applicationVersion":version.to_string(),"createdAt":chrono::Utc::now().to_rfc3339(),"files":files,"credentials":vault.is_some()}),
        )?;
        folder.join(format!(
            "Nola-{}-{}.nola-backup",
            chrono::Utc::now().format("%Y-%m-%d"),
            Uuid::new_v4().simple()
        ))
    } else {
        if let Some(values) = secrets {
            #[cfg(windows)]
            {
                let mut data = json!({});
                for (k, v) in values {
                    data[k] = json!(STANDARD.encode(crate::auth::protect(v.as_bytes(), true)?))
                }
                durable(&stage.path().join("credentials.json"), &data)?;
            }
            #[cfg(not(windows))]
            {
                drop(values);
                return Err("CREDENTIAL_ENCRYPTION_UNAVAILABLE".into());
            }
        }
        let path = stage.path().join("settings.json");
        if path.exists() {
            let mut value = read_json(&path);
            if !value.is_object() {
                return Err(INVALID.into());
            }
            value["modelStoragePath"] = json!("");
            durable(&path, &value)?;
        }
        if restore {
            parent.join(format!("Nola-Restored-{}", Uuid::new_v4()))
        } else if fs::read_dir(folder)
            .map_err(err)?
            .filter_map(|v| v.ok())
            .any(|v| v.path() != stage.path())
        {
            return Err("DATA_BACKUP_LOCATION".into());
        } else {
            folder.to_path_buf()
        }
    };
    if relocate {
        let mut moved = Vec::new();
        for child in fs::read_dir(stage.path()).map_err(err)? {
            let path = child.map_err(err)?.path();
            let dst = target.join(path.file_name().ok_or(INVALID)?);
            if dst.exists() || fs::rename(&path, &dst).is_err() {
                for (old, new) in moved {
                    let _ = fs::rename(new, old);
                }
                return Err("DATA_BACKUP_LOCATION".into());
            }
            moved.push((path, dst));
        }
    } else {
        fs::rename(stage.path(), &target).map_err(err)?;
    }
    if restore || relocate {
        durable(
            &crate::default_root(app)
                .map_err(err)?
                .join("data-location.json"),
            &json!({"version":1,"dataRoot":target}),
        )?;
    }
    if !relocate {
        durable(
            &if restore {
                target.clone()
            } else {
                root.clone()
            }
            .join(STATE),
            &json!({"state":"completed","action":action,"at":chrono::Utc::now().to_rfc3339(),"path":target}),
        )?;
    }
    Ok(json!(true))
}

fn storage(app: &AppHandle, location: Option<PathBuf>) -> Reply {
    let ctx = app.state::<Desktop>();
    let path = location
        .or_else(|| {
            settings(app)["modelStoragePath"]
                .as_str()
                .map(PathBuf::from)
                .filter(|p| p.is_absolute())
        })
        .unwrap_or_else(|| ctx.root.clone());
    let bytes = crate::services::size(&path);
    Ok(
        json!({"activePath":ctx.storage,"configuredPath":path,"restartRequired":ctx.storage!=path,"usedBytes":bytes}),
    )
}
fn inventory(app: &AppHandle, clean: Option<(&str, SystemTime)>) -> Reply {
    let ctx = app.state::<Desktop>();
    let mut usage = json!({});
    let mut clearable = json!({"logs":0,"cache":0});
    let mut freed = 0;
    for &(name, kind) in ENTRIES {
        if clean.is_some_and(|(k, _)| kind != k) {
            continue;
        }
        let base = if kind == "models" {
            &ctx.storage
        } else {
            &ctx.root
        };
        let mut files = vec![];
        collect(base, name, false, &mut files)?;
        if name == "cache" && ctx.root != ctx.storage {
            collect(&ctx.storage, name, false, &mut files)?
        }
        for (relative, path, bytes) in files {
            let category = if name == "meetings"
                && (relative.ends_with(".mp3") || relative.ends_with(".wav"))
            {
                "audio"
            } else {
                kind
            };
            usage[category] = json!(usage[category].as_u64().unwrap_or_default() + bytes);
            if (category == "logs" && path != system::log_path(app) && relative.ends_with(".jsonl"))
                || (category == "cache"
                    && !relative.starts_with("cache/tmp/")
                    && !relative.starts_with("cache/session-journal/")
                    && !relative.starts_with("cache/.downloads/"))
            {
                clearable[category] =
                    json!(clearable[category].as_u64().unwrap_or_default() + bytes);
                if let Some((kind, cutoff)) = clean {
                    let unchanged = fs::symlink_metadata(&path).is_ok_and(|meta| {
                        meta.is_file()
                            && !linked(&meta)
                            && meta.len() == bytes
                            && meta.modified().is_ok_and(|time| time < cutoff)
                            && meta.created().is_ok_and(|time| time < cutoff)
                    });
                    if kind == category && unchanged && fs::remove_file(&path).is_ok() {
                        freed += bytes;
                    }
                }
            }
        }
    }
    if clean.is_some() {
        return Ok(json!(freed));
    }
    Ok(
        json!({"root":ctx.root,"usage":usage,"clearable":clearable,"lastResult":read_json(&ctx.root.join(STATE))}),
    )
}
pub async fn handle(app: &AppHandle, ch: &str, args: &[Value]) -> Reply {
    let read_only = matches!(ch, "desktop-data:snapshot" | "storage:get");
    let (_mutation, _reader, _writer) = if read_only {
        (None, Some(DATA_ACCESS.read().await), None)
    } else {
        let mutation = DATA_MUTATION
            .try_lock()
            .map_err(|_| "DATA_OPERATION_BUSY")?;
        (Some(mutation), None, Some(DATA_ACCESS.write().await))
    };
    let app = app.clone();
    let channel = ch.to_owned();
    if !read_only
        && (!crate::services::activity()["owner"].is_null()
            || crate::meeting::active().await
            || !app
                .state::<engine::Workers>()
                .session
                .lock()
                .await
                .is_null())
    {
        return Err("DATA_OPERATION_BUSY".into());
    }
    let input = args.first().cloned().unwrap_or_default();
    if ch == "desktop-data:backup"
        && input["password"]
            .as_str()
            .is_some_and(|v| v.chars().count() < 12)
    {
        return Err("DATA_PASSWORD_REQUIRED".into());
    }
    let folder = if matches!(
        ch,
        "storage:choose" | "desktop-data:backup" | "desktop-data:restore"
    ) {
        let Some(folder) = app.dialog().file().blocking_pick_folder() else {
            return if ch == "storage:choose" {
                Ok(Value::Null)
            } else {
                Ok(json!(false))
            };
        };
        let path = folder.into_path().map_err(err)?;
        if !path.is_absolute() {
            return Err("DATA_BACKUP_LOCATION".into());
        }
        if ch == "storage:choose" && path == app.state::<Desktop>().root {
            return storage(&app, None);
        }
        crate::services::flush(&app).await?;
        engine::restart(&app).await;
        Some(path)
    } else {
        None
    };
    let context = app.clone();
    let result = tokio::task::spawn_blocking(move || match channel.as_str() {
        "desktop-data:snapshot" => inventory(&context, None),
        "desktop-data:clear-cache" | "desktop-data:clear-logs" => {
            let cutoff = input
                .as_u64()
                .and_then(|ms| SystemTime::UNIX_EPOCH.checked_add(Duration::from_millis(ms)))
                .filter(|time| *time <= SystemTime::now())
                .ok_or("DATA_BACKUP_INVALID")?;
            let kind = if channel.ends_with("cache") {
                "cache"
            } else {
                "logs"
            };
            inventory(&context, Some((kind, cutoff)))
        }
        "storage:get" => storage(
            &context,
            read_json(
                &crate::default_root(&context)
                    .map_err(err)?
                    .join("data-location.json"),
            )["dataRoot"]
                .as_str()
                .map(PathBuf::from)
                .filter(|p| p.is_absolute() && *p != context.state::<Desktop>().root),
        ),
        _ => {
            let path = folder.ok_or(INVALID)?;
            let action = channel.split_once(':').ok_or(INVALID)?.1;
            let success = transfer(&context, &path, action, &input)?;
            if action == "choose" {
                storage(&context, Some(path))
            } else {
                Ok(success)
            }
        }
    })
    .await
    .map_err(err)??;
    if matches!(ch, "desktop-data:backup" | "desktop-data:restore") && result == true {
        crate::shutdown(&app, true, true)
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn vault_round_trip() {
        let legacy = json!({"salt":"01010101010101010101010101010101","iv":"020202020202020202020202","data":"UgvaIf1zmdjZ3GLyx0/pHSEJY0tA5hg=","tag":"85983d07bd34c10ac202e1c8a8bbce10"});
        assert_eq!(
            unseal("compatibility", &legacy).unwrap()["cloud"],
            "legacy test"
        );
        let values = BTreeMap::from([("cloud".to_owned(), "test token".to_owned())]);
        let v = seal("test-password", &values).unwrap();
        assert_eq!(unseal("test-password", &v).unwrap(), values);
        assert_eq!(
            unseal("wrong-password", &v).unwrap_err(),
            "DATA_PASSWORD_INVALID"
        );
    }
    #[test]
    fn restore_rejects_unsafe_names() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("models")).unwrap();
        for name in [
            "models/..",
            "models/NUL",
            "models/a:b",
            "models/file.",
            "models/abc\\..",
            "credentials.json",
            "/models",
            "logs/a",
        ] {
            assert!(safe(dir.path(), name).is_err());
        }
    }
}
