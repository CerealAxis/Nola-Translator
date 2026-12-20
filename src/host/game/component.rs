//! The installer supplies the trusted file list. Only download the platform archive on demand.
use super::*;
use serde::Deserialize;
use std::io::{Read, Write};
use tokio::sync::Mutex as AsyncMutex;

const INVALID: &str = "gameComponentInvalid";
const FAILED: &str = "gameComponentDownloadFailed";
static INSTALL: AsyncMutex<()> = AsyncMutex::const_new(());

#[derive(Deserialize)]
struct Package {
    version: String,
    file: String,
    bytes: u64,
    sha256: String,
    files: Vec<Entry>,
}

#[derive(Deserialize)]
struct Entry {
    path: String,
    bytes: u64,
    sha256: String,
    executable: bool,
}

fn resources(app: &AppHandle) -> Result<PathBuf, String> {
    if cfg!(debug_assertions) {
        Ok(Path::new(env!("CARGO_MANIFEST_DIR")).join("build"))
    } else {
        app.path().resource_dir().map_err(err)
    }
}

fn package(app: &AppHandle) -> Result<Package, String> {
    let path = resources(app)?.join("game-component.json");
    let pkg: Package =
        serde_json::from_reader(fs::File::open(path).map_err(|_| INVALID)?).map_err(|_| INVALID)?;
    let platform = match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "x86_64") => "Windows-x64",
        ("linux", "x86_64") => "Linux-x64",
        ("macos", "x86_64") => "macOS-x64",
        ("macos", "aarch64") => "macOS-arm64",
        _ => return Err(INVALID.into()),
    };
    let version = app.package_info().version.to_string();
    if pkg.version != version
        || pkg.file != format!("Nola-Translator-{version}-{platform}-Game.zip")
        || pkg.sha256.len() != 64
        || !pkg.sha256.bytes().all(|b| b.is_ascii_hexdigit())
        || pkg.bytes == 0
        || pkg.files.is_empty()
        || pkg.files.iter().any(|file| {
            !file.path.starts_with("game-")
                || file.path.contains(['\\', ':'])
                || file
                    .path
                    .split('/')
                    .any(|part| matches!(part, "" | "." | ".."))
        })
    {
        return Err(INVALID.into());
    }
    Ok(pkg)
}

pub(super) fn file_info(app: &AppHandle, path: &str) -> Result<(u64, String), String> {
    package(app)?
        .files
        .into_iter()
        .find(|f| f.path == path)
        .map(|f| (f.bytes, f.sha256))
        .ok_or_else(|| INVALID.into())
}

pub(super) fn available(app: &AppHandle, path: &str) -> bool {
    file_info(app, path).is_ok()
}

fn target(app: &AppHandle, pkg: &Package) -> PathBuf {
    crate::runtimes::directory(&app.state::<Desktop>().storage)
        .join("game-components")
        .join(&pkg.sha256)
}

pub(super) fn directory(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(target(app, &package(app)?))
}

fn verified(root: &Path, pkg: &Package) -> bool {
    if !root
        .symlink_metadata()
        .is_ok_and(|meta| meta.is_dir() && !offline::linked(&meta))
    {
        return false;
    }
    pkg.files.iter().all(|item| {
        let path = root.join(&item.path);
        let Ok(meta) = path.symlink_metadata() else {
            return false;
        };
        #[cfg(unix)]
        if item.executable {
            use std::os::unix::fs::PermissionsExt;
            if meta.permissions().mode() & 0o100 == 0 {
                return false;
            }
        }
        meta.is_file()
            && !offline::linked(&meta)
            && meta.len() == item.bytes
            && digest(&path).is_ok_and(|hash| hash == item.sha256)
    })
}

pub(super) async fn status(app: &AppHandle) -> Reply {
    let pkg = package(app)?;
    let root = target(app, &pkg);
    tokio::task::spawn_blocking(move || {
        Ok(json!({"ready":verified(&root, &pkg), "bytes":pkg.bytes}))
    })
    .await
    .map_err(err)?
}

fn install(archive: &Path, target: &Path, pkg: &Package, staging: &Path) -> Result<(), String> {
    let archive = fs::File::open(archive).map_err(err)?;
    let mut zip = zip::ZipArchive::new(archive).map_err(|_| INVALID)?;
    if zip.len() != pkg.files.len() {
        return Err(INVALID.into());
    }
    let ready = staging.join("ready");
    for item in &pkg.files {
        // Output paths come only from the installed manifest, never from a ZIP entry.
        let mut input = zip.by_name(&item.path).map_err(|_| INVALID)?;
        if input.size() != item.bytes || !input.is_file() {
            return Err(INVALID.into());
        }
        let path = ready.join(&item.path);
        fs::create_dir_all(path.parent().ok_or(INVALID)?).map_err(err)?;
        let mut output = fs::File::create_new(&path).map_err(err)?;
        std::io::copy(
            &mut input.by_ref().take(item.bytes.saturating_add(1)),
            &mut output,
        )
        .map_err(err)?;
        output.flush().map_err(err)?;
        if item.executable {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                output
                    .set_permissions(fs::Permissions::from_mode(0o755))
                    .map_err(err)?;
            }
        }
    }
    if !verified(&ready, pkg) {
        return Err(INVALID.into());
    }
    if !target.exists() {
        return fs::rename(ready, target).map_err(err);
    }
    if verified(target, pkg) {
        return Ok(());
    }
    let backup = staging.join("damaged");
    fs::rename(target, &backup).map_err(err)?;
    if let Err(error) = fs::rename(ready, target) {
        fs::rename(backup, target).map_err(err)?;
        return Err(err(error));
    }
    Ok(())
}

async fn prepare(app: &AppHandle, pkg: Package, root: PathBuf) -> Result<(), String> {
    let base = root.parent().ok_or(INVALID)?;
    fs::create_dir_all(base).map_err(err)?;
    let stage = tempfile::tempdir_in(base).map_err(err)?;
    let local = resources(app)?.join(&pkg.file);
    let archive = if local.is_file() {
        let expected = pkg.sha256.clone();
        tokio::task::spawn_blocking(move || {
            if digest(&local)? != expected {
                return Err(INVALID.to_owned());
            }
            Ok(local)
        })
        .await
        .map_err(err)??
    } else {
        let path = stage.path().join("component.zip");
        let url = format!("https://www.nolax.org/downloads/game/{}", pkg.file);
        let part = json!({"name":pkg.file,"sha256":pkg.sha256,"bytes":pkg.bytes});
        let mut last = 0;
        crate::runtimes::download_component(app, &url, &path, &part, |current, total| {
            let percent = current.saturating_mul(99) / total;
            if percent != last {
                last = percent;
                let _ = app.emit("game:component-progress", [percent]);
            }
        })
        .await
        .map_err(|reason| {
            if reason == "checksumMismatch" {
                INVALID
            } else {
                FAILED
            }
        })?;
        path
    };
    tokio::task::spawn_blocking(move || install(&archive, &root, &pkg, stage.path()))
        .await
        .map_err(err)?
}

pub(super) async fn ensure(app: &AppHandle) -> Result<(), String> {
    let _guard = INSTALL.lock().await;
    let pkg = package(app)?;
    let root = target(app, &pkg);
    let (pkg, root, ready) = tokio::task::spawn_blocking(move || {
        let ready = verified(&root, &pkg);
        (pkg, root, ready)
    })
    .await
    .map_err(err)?;
    if ready {
        return Ok(());
    }
    let _ = app.emit("game:component-progress", [0]);
    let result = prepare(app, pkg, root).await;
    if result.is_ok() {
        let _ = app.emit("game:component-progress", [100]);
    }
    let _ = app.emit("game:component-progress", [Value::Null]);
    result.map_err(|reason| {
        if reason == FAILED {
            FAILED.into()
        } else {
            INVALID.into()
        }
    })
}
