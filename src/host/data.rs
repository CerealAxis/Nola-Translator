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
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, SystemTime},
};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;

type Result<T> = std::result::Result<T, String>;
type DataFile = (String, PathBuf, u64);
const INVALID: &str = "DATA_BACKUP_INVALID";
const STATE: &str = "desktop-data-state.json";
const LOCATION: &str = "data-location.json";
const ELECTRON_MOVE: &str = "data-migration-pending.json";
const LOCATION_VERSION: u64 = 2;
const ROOT_UNAVAILABLE: &str =
    "The selected Nola data folder is unavailable. Reconnect its drive before starting Nola.";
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
    ("document-drafts", "content"),
    ("local-call", "content"),
    ("unity-installations", "relocation"),
    ("voices.sqlite3", "content"),
    ("voices", "audio"),
    ("credentials.json", "credentials"),
    ("chatgpt-plan.json", "credentials"),
    ("session-journal", "runtime"),
    ("models", "models"),
    ("runtimes", "models"),
    ("cache", "cache"),
    ("logs", "logs"),
];
static DATA_ACCESS: tokio::sync::RwLock<()> = tokio::sync::RwLock::const_new(());
// A mutation can wait for readers while still rejecting a second mutation.
static DATA_MUTATION: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
static TRANSFER_COMMITTED: AtomicBool = AtomicBool::new(false);

pub(crate) fn access() -> Result<tokio::sync::RwLockReadGuard<'static, ()>> {
    let guard = DATA_ACCESS.try_read().map_err(|_| "DATA_OPERATION_BUSY")?;
    if TRANSFER_COMMITTED.load(Ordering::Acquire) {
        return Err("DATA_OPERATION_BUSY".into());
    }
    Ok(guard)
}

fn installed_data(executable_directory: &Path) -> PathBuf {
    if executable_directory
        .file_name()
        .is_some_and(|name| name.eq_ignore_ascii_case("App"))
    {
        if let Some(parent) = executable_directory.parent() {
            return parent.join("Data");
        }
    }
    executable_directory.join("Data")
}

fn default_root(app: &AppHandle) -> Result<PathBuf> {
    if cfg!(debug_assertions) {
        return Ok(std::env::var_os("NOLA_DEV_DATA_ROOT")
            .map(PathBuf::from)
            .filter(|path| path.is_absolute())
            .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR"))));
    }
    if cfg!(windows) {
        let exe = std::env::current_exe().map_err(err)?;
        return Ok(installed_data(
            exe.parent().ok_or("No application directory")?,
        ));
    }
    app.path().app_data_dir().map_err(err)
}

fn absolute_path(value: &Value) -> Option<PathBuf> {
    value
        .as_str()
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
}

fn location(root: &Path) -> (Option<PathBuf>, bool) {
    let saved = read_json(&root.join(LOCATION));
    (
        absolute_path(&saved["dataRoot"]),
        saved["version"].as_u64() == Some(LOCATION_VERSION),
    )
}

fn contains_desktop_data(root: &Path) -> bool {
    ENTRIES.iter().any(|(name, kind)| {
        if matches!(*kind, "cache" | "logs") {
            return false;
        }
        let entry = root.join(name);
        entry.is_file() || fs::read_dir(entry).is_ok_and(|mut entries| entries.next().is_some())
    })
}

pub(crate) struct DataRoot {
    pub path: PathBuf,
    pub legacy_model_root: Option<PathBuf>,
}

fn existing_root(path: PathBuf) -> Result<DataRoot> {
    if !path.is_dir() {
        return Err(ROOT_UNAVAILABLE.into());
    }
    Ok(DataRoot {
        path,
        legacy_model_root: None,
    })
}

fn select_root(
    base: PathBuf,
    profile: Option<&Path>,
    legacy_installs: &[PathBuf],
) -> Result<DataRoot> {
    let (mut configured, tauri_selected) = location(&base);
    if tauri_selected {
        if let Some(root) = configured {
            return existing_root(root);
        }
    }
    if configured.is_none() {
        configured = legacy_installs.iter().find_map(|root| location(root).0);
    }

    // Electron does not remove anything from the source before committing every copy.
    // Keep the complete tree in use after an interruption, without replaying its removals.
    for root in std::iter::once(&base).chain(legacy_installs) {
        let pending = read_json(&root.join(ELECTRON_MOVE));
        let Some(source) = absolute_path(&pending["from"]) else {
            continue;
        };
        if pending["copied"] == true {
            return existing_root(configured.unwrap_or_else(|| root.clone()));
        }
        let mut selected = existing_root(source)?;
        selected.legacy_model_root = pending["extra"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(absolute_path)
            .find(|path| path.join("models").is_dir() || path.join("runtimes").is_dir());
        return Ok(selected);
    }
    if let Some(root) = configured {
        return existing_root(root);
    }
    let path = profile
        .filter(|root| contains_desktop_data(root))
        .map(Path::to_owned)
        .or_else(|| {
            std::iter::once(&base)
                .chain(legacy_installs)
                .find(|root| contains_desktop_data(root))
                .cloned()
        })
        .unwrap_or(base);
    Ok(DataRoot {
        path,
        legacy_model_root: None,
    })
}

#[cfg(windows)]
fn legacy_install_roots(_: &AppHandle) -> Vec<PathBuf> {
    use winreg::{
        enums::{HKEY_CURRENT_USER, KEY_READ, KEY_WOW64_32KEY, KEY_WOW64_64KEY},
        RegKey,
    };

    // Electron Builder 26 derived this install key from com.nola-translator.app.
    const ELECTRON_INSTALL: &str = r"Software\ad5cce62-08fa-5b89-b5d5-2203d6c1751b";
    let user = RegKey::predef(HKEY_CURRENT_USER);
    let mut roots = Vec::new();
    for registry_view in [KEY_WOW64_64KEY, KEY_WOW64_32KEY] {
        let directory = user
            .open_subkey_with_flags(ELECTRON_INSTALL, KEY_READ | registry_view)
            .and_then(|key| key.get_value::<String, _>("InstallLocation"))
            .ok()
            .map(PathBuf::from)
            .filter(|path| path.is_absolute());
        if let Some(directory) = directory {
            let root = installed_data(&directory);
            if !roots.contains(&root) {
                roots.push(root);
            }
        }
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        let fixed = PathBuf::from(local).join("Programs/Nola Translator");
        if fixed.is_absolute() {
            roots.extend([fixed.join("Data"), fixed]);
        }
    }
    roots
}

#[cfg(not(windows))]
fn legacy_install_roots(app: &AppHandle) -> Vec<PathBuf> {
    let mut roots: Vec<_> = std::env::current_exe()
        .ok()
        .and_then(|path| path.parent().map(installed_data))
        .into_iter()
        .collect();
    if cfg!(target_os = "macos") {
        let bundled = Path::new("Nola Translator.app/Contents/MacOS/Data");
        if let Ok(home) = app.path().home_dir() {
            roots.push(home.join("Applications").join(bundled));
        }
        roots.push(Path::new("/Applications").join(bundled));
    } else {
        roots.push(PathBuf::from("/opt/Nola Translator/Data"));
    }
    roots
}

pub(crate) fn resolve_root(app: &AppHandle) -> Result<DataRoot> {
    let base = default_root(app)?;
    if cfg!(debug_assertions) {
        return select_root(base, None, &[]);
    }
    let profile = app
        .path()
        .config_dir()
        .map_err(err)?
        .join("Nola Translator");
    select_root(base, Some(&profile), &legacy_install_roots(app))
}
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
            name == *key && !matches!(*kind, "credentials" | "runtime" | "cache" | "logs" | "relocation")
        })
}
pub(crate) fn linked(meta: &fs::Metadata) -> bool {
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
fn collect(base: &Path, rel: &str, strict: bool, items: &mut Vec<DataFile>) -> Result<()> {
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

#[derive(Default)]
struct TransferPlan {
    entries: Vec<DataFile>,
    hashes: BTreeMap<String, String>,
    secrets: Option<BTreeMap<String, String>>,
}

fn restore_plan(
    folder: &Path,
    version: &semver::Version,
    password: Option<&str>,
) -> Result<TransferPlan> {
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
    let mut names = HashSet::new();
    let mut plan = TransferPlan::default();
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
        let hash = item["hash"].as_str().ok_or(INVALID)?;
        if rel == "vault.json" {
            if size > 5000000 || checksum(&source)? != hash {
                return Err(INVALID.into());
            }
            plan.secrets = Some(unseal(
                password.ok_or("DATA_PASSWORD_REQUIRED")?,
                &read_json(&source),
            )?);
        } else {
            plan.entries.push((rel.to_owned(), source, size));
            plan.hashes.insert(rel.to_owned(), hash.to_owned());
        }
    }
    if manifest["credentials"] != plan.secrets.is_some() {
        return Err(INVALID.into());
    }
    Ok(plan)
}

fn local_files(
    root: &Path,
    models: &Path,
    relocate: bool,
    options: &Value,
) -> Result<Vec<DataFile>> {
    let mut entries = vec![];
    for &(name, kind) in ENTRIES {
        if matches!(kind, "cache" | "logs" | "runtime")
            || matches!(kind, "credentials" | "relocation") && !relocate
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
    // The SQLite backup already includes committed WAL data.
    entries.retain(|(rel, _, _)| {
        !(rel.ends_with(".sqlite3-wal")
            || rel.ends_with(".sqlite3-shm")
            || !relocate
                && options["audio"] != true
                && rel.starts_with("meetings/")
                && [".wav", ".mp3"]
                    .iter()
                    .any(|ext| rel.to_lowercase().ends_with(ext)))
    });
    if entries.len() > 200000 {
        return Err(INVALID.into());
    }
    Ok(entries)
}

fn require_absent(path: &Path) -> Result<()> {
    match fs::symlink_metadata(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Ok(_) => Err("DATA_BACKUP_LOCATION".into()),
        Err(error) => Err(err(error)),
    }
}

fn publish_relocation(
    stage: &Path,
    target: &Path,
    commit: impl FnOnce() -> Result<()>,
) -> Result<()> {
    for entry in fs::read_dir(target).map_err(err)? {
        if entry.map_err(err)?.path() != stage {
            return Err("DATA_BACKUP_LOCATION".into());
        }
    }
    let moves = fs::read_dir(stage)
        .map_err(err)?
        .map(|entry| entry.map(|entry| (entry.path(), target.join(entry.file_name()))))
        .collect::<io::Result<Vec<_>>>()
        .map_err(err)?;
    let mut published = 0;
    let result = (|| {
        for (staged, final_path) in &moves {
            require_absent(final_path)?;
            fs::rename(staged, final_path).map_err(|_| "DATA_BACKUP_LOCATION")?;
            published += 1;
        }
        commit()
    })();
    if let Err(mut error) = result {
        for (staged, final_path) in moves[..published].iter().rev() {
            if let Err(rollback) =
                require_absent(staged).and_then(|_| fs::rename(final_path, staged).map_err(err))
            {
                error.push_str(&format!(". Could not roll back staged data: {rollback}"));
            }
        }
        return Err(error);
    }
    Ok(())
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
    let TransferPlan {
        entries,
        hashes,
        secrets,
    } = if restore {
        restore_plan(folder, version, options.as_str())?
    } else {
        TransferPlan {
            entries: local_files(root, models, relocate, options)?,
            ..TransferPlan::default()
        }
    };
    let total = entries
        .iter()
        .try_fold(0u64, |n, (_, _, size)| n.checked_add(*size))
        .ok_or(INVALID)?;
    if fs2::available_space(parent).map_err(err)? < total.saturating_add(16 * 1024 * 1024) {
        return Err("DISK_SPACE_INSUFFICIENT".into());
    }
    let mut files = vec![];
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
            if hashes.get(&rel) != Some(&hash) {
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
        let mut credentials = false;
        if let Some(password) = options["password"].as_str() {
            if password.chars().count() < 12 {
                return Err("DATA_PASSWORD_REQUIRED".into());
            }
            let values = crate::auth::backup_credentials(app)?;
            if !values.is_empty() {
                let path = stage.path().join("vault.json");
                durable(&path, &seal(password, &values)?)?;
                files.push(json!({"path":"vault.json","size":path.metadata().map_err(err)?.len(),"hash":checksum(&path)?}));
                credentials = true;
            }
        }
        durable(
            &stage.path().join("manifest.json"),
            &json!({"version":1,"applicationVersion":version.to_string(),"createdAt":chrono::Utc::now().to_rfc3339(),"files":files,"credentials":credentials}),
        )?;
        folder.join(format!(
            "Nola-{}-{}.nola-backup",
            chrono::Utc::now().format("%Y-%m-%d"),
            Uuid::new_v4().simple()
        ))
    } else {
        #[cfg(windows)]
        if let Some(values) = secrets {
            let mut data = json!({});
            for (k, v) in values {
                if crate::auth::portable_key(&k) && !v.is_empty() {
                    data[k] = json!(STANDARD.encode(crate::auth::protect(v.as_bytes(), true)?));
                }
            }
            durable(&stage.path().join("credentials.json"), &data)?;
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
        let drafts = stage.path().join("document-drafts/session.json");
        if restore && !drafts.exists() {
            durable(&drafts, &json!({"files":[]}))?;
        }
        if restore {
            parent.join(format!("Nola-Restored-{}", Uuid::new_v4()))
        } else {
            folder.to_path_buf()
        }
    };
    let record_success = || {
        let folder = if restore { &target } else { root };
        durable(
            &folder.join(STATE),
            &json!({"state":"completed","action":action,"at":chrono::Utc::now().to_rfc3339(),"path":target}),
        )
    };
    let commit_location = || {
        if restore {
            record_success()?;
        }
        durable(
            &default_root(app)?.join(LOCATION),
            &json!({"version":LOCATION_VERSION,"dataRoot":target}),
        )
    };
    if relocate {
        #[cfg(windows)]
        publish_relocation(stage.path(), &target, commit_location)?;
        #[cfg(not(windows))]
        publish_relocation(stage.path(), &target, || {
            crate::auth::relocate_credentials(app, &target, commit_location)
        })?;
        return Ok(json!(true));
    }
    fs::rename(stage.path(), &target).map_err(err)?;
    if restore {
        #[cfg(windows)]
        let result = commit_location();
        #[cfg(not(windows))]
        let result = if let Some(values) = secrets {
            crate::auth::restore_credentials(&target, &values, false, commit_location)
        } else {
            commit_location()
        };
        if let Err(mut error) = result {
            if let Err(rollback) = fs::rename(&target, stage.path()) {
                error.push_str(&format!(". Could not roll back restored data: {rollback}"));
            }
            return Err(error);
        }
    } else {
        record_success()?;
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
        .unwrap_or_else(|| ctx.storage.clone());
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
            } else if kind == "relocation" {
                "content"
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
    let _mutation = (!read_only)
        .then(|| DATA_MUTATION.try_lock().map_err(|_| "DATA_OPERATION_BUSY"))
        .transpose()?;
    let app = app.clone();
    let channel = ch.to_owned();
    let _reservation = if read_only {
        None
    } else {
        if !crate::services::activity()["owner"].is_null() {
            return Err("DATA_OPERATION_BUSY".into());
        }
        Some(crate::realtime::reserve_maintenance().ok_or("DATA_OPERATION_BUSY")?)
    };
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
        Some(path)
    } else {
        None
    };
    let (reader, writer) = if read_only {
        (Some(access()?), None)
    } else {
        let writer = DATA_ACCESS.try_write().map_err(|_| "DATA_OPERATION_BUSY")?;
        if TRANSFER_COMMITTED.load(Ordering::Acquire)
            || !crate::services::activity()["owner"].is_null()
        {
            return Err("DATA_OPERATION_BUSY".into());
        }
        (None, Some(writer))
    };
    if folder.is_some() {
        engine::restart(&app).await?;
    }
    let context = app.clone();
    tokio::task::spawn_blocking(move || {
        let (_reader, _writer, _mutation, _reservation) = (reader, writer, _mutation, _reservation);
        match channel.as_str() {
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
            "storage:get" => storage(&context, {
                let (root, tauri_selected) = location(&default_root(&context)?);
                root.filter(|path| tauri_selected && *path != context.state::<Desktop>().root)
            }),
            _ => {
                let path = folder.ok_or(INVALID)?;
                let action = channel.split_once(':').ok_or(INVALID)?.1;
                let success = transfer(&context, &path, action, &input)?;
                TRANSFER_COMMITTED.store(true, Ordering::Release);
                crate::shutdown(&context, true, true);
                if action == "choose" {
                    storage(&context, Some(path))
                } else {
                    Ok(success)
                }
            }
        }
    })
    .await
    .map_err(err)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn relocation_snapshots_uncheckpointed_comic_data_without_source_sidecars() {
        let root = tempfile::tempdir().unwrap();
        let comics = root.path().join("comics");
        fs::create_dir(&comics).unwrap();
        let source_path = comics.join("library-v2.sqlite3");
        let source = rusqlite::Connection::open(&source_path).unwrap();
        source
            .execute_batch(
                "PRAGMA journal_mode=WAL;
                 PRAGMA wal_autocheckpoint=0;
                 CREATE TABLE projects (name TEXT NOT NULL);
                 INSERT INTO projects VALUES ('saved in WAL');",
            )
            .unwrap();
        let wal = comics.join("library-v2.sqlite3-wal");
        assert!(fs::metadata(&wal).unwrap().len() > 32);

        let entries = local_files(root.path(), root.path(), true, &Value::Null).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].0, "comics/library-v2.sqlite3");
        let output = tempfile::tempdir().unwrap();
        let snapshot = output.path().join("library-v2.sqlite3");
        sqlite(&entries[0].1, Some(&snapshot)).unwrap();
        let restored = rusqlite::Connection::open(&snapshot).unwrap();
        let name: String = restored
            .query_row("SELECT name FROM projects", [], |row| row.get(0))
            .unwrap();
        assert_eq!(name, "saved in WAL");
        assert!(wal.is_file());
    }

    #[test]
    fn a_failed_relocation_pointer_commit_can_be_retried() {
        let root = tempfile::tempdir().unwrap();
        let original = root.path().join("original");
        let target = root.path().join("target");
        let base = root.path().join("base");
        fs::create_dir(&original).unwrap();
        fs::create_dir(&target).unwrap();
        fs::write(original.join("settings.json"), b"original").unwrap();
        durable(&base.join(LOCATION), &json!({"dataRoot":original})).unwrap();
        let blocked = root.path().join("blocked");
        fs::write(&blocked, b"this path is a file").unwrap();
        let stage = tempfile::tempdir_in(&target).unwrap();
        fs::write(stage.path().join("settings.json"), b"copied").unwrap();
        fs::create_dir(stage.path().join("models")).unwrap();
        fs::write(stage.path().join("models/sample"), b"model").unwrap();

        assert!(publish_relocation(stage.path(), &target, || {
            durable(&blocked.join(LOCATION), &json!({"dataRoot":target}))
        })
        .is_err());
        assert_eq!(fs::read_dir(&target).unwrap().count(), 1);
        assert_eq!(
            fs::read(stage.path().join("settings.json")).unwrap(),
            b"copied"
        );
        assert_eq!(
            fs::read(stage.path().join("models/sample")).unwrap(),
            b"model"
        );
        assert_eq!(location(&base).0.as_deref(), Some(original.as_path()));

        publish_relocation(stage.path(), &target, || {
            durable(&base.join(LOCATION), &json!({"dataRoot":target}))
        })
        .unwrap();
        assert_eq!(location(&base).0.as_deref(), Some(target.as_path()));
        assert_eq!(fs::read(target.join("settings.json")).unwrap(), b"copied");
        assert_eq!(
            fs::read(original.join("settings.json")).unwrap(),
            b"original"
        );
    }

    #[test]
    fn relocation_leaves_an_occupied_folder_untouched() {
        let target = tempfile::tempdir().unwrap();
        let stage = tempfile::tempdir_in(target.path()).unwrap();
        let occupied = target.path().join("user-file");
        fs::write(&occupied, b"user content").unwrap();
        fs::write(stage.path().join("settings.json"), b"staged settings").unwrap();

        assert!(publish_relocation(stage.path(), target.path(), || panic!(
            "commit must not run"
        ))
        .is_err());
        assert_eq!(fs::read(occupied).unwrap(), b"user content");
        assert!(!target.path().join("settings.json").exists());
    }

    #[test]
    fn upgrade_uses_the_complete_data_root_without_moving_files() {
        let fixture = tempfile::tempdir().unwrap();
        let base = fixture.path().join("Data");
        let profile = fixture.path().join("Nola Translator");
        let old_install = fixture.path().join("old-install/Data");
        let target = fixture.path().join("custom-data");
        let source = fixture.path().join("previous-data");
        let model_store = fixture.path().join("previous-models");
        fs::create_dir_all(&old_install).unwrap();
        fs::create_dir_all(&profile).unwrap();
        fs::create_dir_all(&source).unwrap();
        fs::create_dir_all(model_store.join("models")).unwrap();
        fs::write(old_install.join("voices.sqlite3"), b"legacy voices").unwrap();
        fs::write(profile.join("history.jsonl"), b"legacy history").unwrap();
        fs::write(source.join("history.jsonl"), b"complete history").unwrap();
        let installs = [old_install.clone()];

        assert_eq!(
            select_root(base.clone(), None, &installs).unwrap().path,
            old_install
        );
        assert_eq!(
            select_root(base.clone(), Some(&profile), &installs)
                .unwrap()
                .path,
            profile
        );
        durable(
            &old_install.join(LOCATION),
            &json!({"version":1,"dataRoot":target}),
        )
        .unwrap();
        assert!(select_root(base.clone(), Some(&profile), &installs).is_err());
        durable(
            &old_install.join(ELECTRON_MOVE),
            &json!({"from":source,"copied":false,"extra":[model_store]}),
        )
        .unwrap();
        for _ in 0..2 {
            let selected = select_root(base.clone(), Some(&profile), &installs).unwrap();
            assert_eq!(selected.path, source);
            assert_eq!(
                selected.legacy_model_root.as_deref(),
                Some(model_store.as_path())
            );
        }
        assert!(!target.exists());
        assert_eq!(
            fs::read(source.join("history.jsonl")).unwrap(),
            b"complete history"
        );

        durable(
            &old_install.join(ELECTRON_MOVE),
            &json!({"version":1,"from":source,"copied":true}),
        )
        .unwrap();
        assert!(select_root(base.clone(), Some(&profile), &installs).is_err());
        fs::create_dir(&target).unwrap();
        fs::write(target.join("history.jsonl"), b"copied history").unwrap();
        assert_eq!(
            select_root(base.clone(), Some(&profile), &installs)
                .unwrap()
                .path,
            target
        );
        durable(
            &base.join(LOCATION),
            &json!({"version":LOCATION_VERSION,"dataRoot":base}),
        )
        .unwrap();
        assert_eq!(
            select_root(base.clone(), Some(&profile), &installs)
                .unwrap()
                .path,
            base
        );
        assert_eq!(
            fs::read(target.join("history.jsonl")).unwrap(),
            b"copied history"
        );
    }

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
