//! Installs the platform's game tools from bundled files and pinned upstream downloads.
use super::*;
use futures_util::{stream, StreamExt};
use serde::Deserialize;
use std::{collections::HashSet, io::Read, sync::Mutex};
use tokio::sync::Mutex as AsyncMutex;

const INVALID: &str = "gameComponentInvalid";
const FAILED: &str = "gameComponentDownloadFailed";
static INSTALL: AsyncMutex<()> = AsyncMutex::const_new(());

#[derive(Deserialize)]
struct Package {
    format: u8,
    files: Vec<Entry>,
    downloads: Vec<Download>,
}

#[derive(Deserialize)]
struct Download {
    kind: ArchiveKind,
    url: String,
    bytes: u64,
    sha256: String,
    files: Vec<Entry>,
}

#[derive(Deserialize)]
enum ArchiveKind {
    #[serde(rename = "file")]
    File,
    #[serde(rename = "zip")]
    Zip,
    #[serde(rename = "7z")]
    SevenZip,
}

#[derive(Deserialize)]
struct Entry {
    path: String,
    bytes: u64,
    sha256: String,
    executable: bool,
    member: Option<String>,
}

enum Source {
    Installed(PathBuf),
    Archive(PathBuf),
    Missing,
}

impl Package {
    fn defer_unity_libraries(&mut self) {
        self.downloads.retain(|download| !download.files.iter().any(|file| {
            file.path.starts_with("game-unity/unity-libs/")
        }));
    }

    fn entries(&self) -> impl Iterator<Item = &Entry> {
        self.files
            .iter()
            .chain(self.downloads.iter().flat_map(|download| &download.files))
    }
}

fn resources(app: &AppHandle) -> Result<PathBuf, String> {
    if cfg!(debug_assertions) {
        Ok(Path::new(env!("CARGO_MANIFEST_DIR")).join("build"))
    } else {
        app.path().resource_dir().map_err(err)
    }
}

fn valid_hash(hash: &str) -> bool {
    hash.len() == 64 && hash.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn valid_path(path: &str) -> bool {
    !path.contains(['\\', ':', '\0'])
        && path.split('/').all(|part| !matches!(part, "" | "." | ".."))
}

fn package(app: &AppHandle) -> Result<(Package, PathBuf), String> {
    let data = fs::read(resources(app)?.join("game-component.json")).map_err(|_| INVALID)?;
    let pkg: Package = serde_json::from_slice(&data).map_err(|_| INVALID)?;
    let mut paths = HashSet::new();
    if pkg.format != 1
        || pkg.files.is_empty()
        || pkg.downloads.is_empty()
        || pkg.downloads.iter().any(|download| {
            download.bytes == 0
                || !valid_hash(&download.sha256)
                || !download.url.starts_with("https://")
                || download.files.is_empty()
                || match download.kind {
                    ArchiveKind::File => {
                        download.files.len() != 1
                            || download.files[0].bytes != download.bytes
                            || download.files[0].sha256 != download.sha256
                            || download.files[0].member.is_some()
                    }
                    ArchiveKind::Zip | ArchiveKind::SevenZip => download
                        .files
                        .iter()
                        .any(|item| !item.member.as_deref().is_some_and(valid_path)),
                }
        })
        || pkg.entries().any(|file| {
            !file.path.starts_with("game-")
                || !valid_path(&file.path)
                || !valid_hash(&file.sha256)
                || !paths.insert(&file.path)
        })
    {
        return Err(INVALID.into());
    }
    let root = crate::runtimes::directory(&app.state::<Desktop>().storage)
        .join("game-components")
        .join(format!("{:x}", Sha256::digest(data)));
    Ok((pkg, root))
}

pub(super) fn file_info(app: &AppHandle, path: &str) -> Result<(u64, String), String> {
    let (pkg, _) = package(app)?;
    let entry = pkg
        .entries()
        .find(|entry| entry.path == path)
        .ok_or(INVALID)?;
    Ok((entry.bytes, entry.sha256.clone()))
}

pub(super) fn available(app: &AppHandle, path: &str) -> bool {
    file_info(app, path).is_ok()
}

pub(super) fn directory(app: &AppHandle) -> Result<PathBuf, String> {
    let (pkg, root) = package(app)?;
    let resources = resources(app)?;
    if crate::runtimes::bundle_dir(app).is_some() && !root.is_dir()
        && verified(&resources, pkg.files.iter())
    {
        return Ok(resources);
    }
    Ok(root)
}

fn matches_file(path: &Path, bytes: u64, sha256: &str, executable: bool) -> bool {
    let Ok(meta) = path.symlink_metadata() else {
        return false;
    };
    if executable {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if meta.permissions().mode() & 0o100 == 0 {
                return false;
            }
        }
    }
    meta.is_file()
        && !offline::linked(&meta)
        && meta.len() == bytes
        && digest(path).is_ok_and(|hash| hash == sha256)
}

fn verified<'a>(root: &Path, entries: impl IntoIterator<Item = &'a Entry>) -> bool {
    root.symlink_metadata()
        .is_ok_and(|meta| meta.is_dir() && !offline::linked(&meta))
        && entries.into_iter().all(|item| {
            matches_file(
                &root.join(&item.path),
                item.bytes,
                &item.sha256,
                item.executable,
            )
        })
}

fn available_sources(pkg: &Package, base: &Path, bundled: Option<&Path>) -> Vec<Source> {
    let installed: Vec<_> = fs::read_dir(base)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .filter(|entry| entry.file_name().to_str().is_some_and(valid_hash))
        .map(|entry| entry.path())
        .collect();
    let cache = base.join("downloads");
    pkg.downloads
        .iter()
        .map(|download| {
            if let Some(root) = installed
                .iter()
                .find(|root| verified(root, &download.files))
            {
                return Source::Installed(root.clone());
            }
            if let Some(path) = bundled.filter(|root| verified(root, &download.files))
            {
                return Source::Installed(path.to_path_buf());
            }
            let archive = cache.join(&download.sha256);
            if matches_file(&archive, download.bytes, &download.sha256, false) {
                return Source::Archive(archive);
            }
            Source::Missing
        })
        .collect()
}

fn missing_bytes(pkg: &Package, sources: &[Source]) -> u64 {
    pkg.downloads
        .iter()
        .zip(sources)
        .filter(|(_, source)| matches!(source, Source::Missing))
        .fold(0u64, |bytes, (download, _)| {
            bytes.saturating_add(download.bytes)
        })
}

pub(super) async fn status(app: &AppHandle) -> Reply {
    let (mut pkg, root) = package(app)?;
    let bundled = crate::runtimes::bundle_dir(app).map(|_| resources(app)).transpose()?;
    if bundled.is_some() {
        pkg.defer_unity_libraries();
    }
    tokio::task::spawn_blocking(move || {
        let ready = verified(&root, pkg.entries())
            || bundled.as_deref().is_some_and(|root| verified(root, pkg.entries()));
        let bytes = if ready {
            0
        } else {
            missing_bytes(
                &pkg,
                &available_sources(&pkg, root.parent().ok_or(INVALID)?, bundled.as_deref()),
            )
        };
        Ok(json!({"ready":ready, "bytes":bytes}))
    })
    .await
    .map_err(err)?
}

fn write_file(root: &Path, item: &Entry, input: &mut dyn Read) -> Result<(), String> {
    let path = root.join(&item.path);
    fs::create_dir_all(path.parent().ok_or(INVALID)?).map_err(err)?;
    let mut output = fs::File::create_new(path).map_err(err)?;
    let bytes =
        std::io::copy(&mut input.take(item.bytes.saturating_add(1)), &mut output).map_err(err)?;
    if bytes != item.bytes {
        return Err(INVALID.into());
    }
    #[cfg(unix)]
    if item.executable {
        use std::os::unix::fs::PermissionsExt;
        output
            .set_permissions(fs::Permissions::from_mode(0o755))
            .map_err(err)?;
    }
    Ok(())
}

fn copy_files(from: &Path, to: &Path, entries: &[Entry]) -> Result<(), String> {
    for item in entries {
        write_file(
            to,
            item,
            &mut fs::File::open(from.join(&item.path)).map_err(err)?,
        )?;
    }
    Ok(())
}

#[cfg(windows)]
fn unpack_7z(archive: &Path, root: &Path, files: &[Entry]) -> Result<(), String> {
    use sevenz_rust2::{ArchiveReader, Error, Password};
    let mut archive = ArchiveReader::open(archive, Password::empty()).map_err(err)?;
    archive
        .for_each_entries(|entry, input| {
            if let Some(item) = files
                .iter()
                .find(|item| item.member.as_deref() == Some(entry.name()))
            {
                if entry.is_directory() || entry.size() != item.bytes {
                    return Err(Error::Other(INVALID.into()));
                }
                write_file(root, item, input).map_err(|error| Error::Other(error.into()))?;
            } else {
                // Solid archives share a stream between entries.
                std::io::copy(input, &mut std::io::sink()).map_err(Error::from)?;
            }
            Ok(true)
        })
        .map_err(err)
}

fn unpack(archive: &Path, root: &Path, download: &Download) -> Result<(), String> {
    if !matches_file(archive, download.bytes, &download.sha256, false) {
        return Err(INVALID.into());
    }
    match download.kind {
        ArchiveKind::File => write_file(
            root,
            &download.files[0],
            &mut fs::File::open(archive).map_err(err)?,
        ),
        ArchiveKind::Zip => {
            let mut zip =
                zip::ZipArchive::new(fs::File::open(archive).map_err(err)?).map_err(err)?;
            for item in &download.files {
                let mut input = zip
                    .by_name(item.member.as_deref().ok_or(INVALID)?)
                    .map_err(err)?;
                if !input.is_file() || input.is_symlink() || input.size() != item.bytes {
                    return Err(INVALID.into());
                }
                write_file(root, item, &mut input)?;
            }
            Ok(())
        }
        ArchiveKind::SevenZip => {
            #[cfg(windows)]
            return unpack_7z(archive, root, &download.files);
            #[cfg(not(windows))]
            Err(INVALID.into())
        }
    }
}

fn install(
    resources: &Path,
    target: &Path,
    pkg: &Package,
    sources: &[Source],
    staging: &Path,
) -> Result<(), String> {
    let ready = staging.join("ready");
    copy_files(resources, &ready, &pkg.files)?;
    for (download, source) in pkg.downloads.iter().zip(sources) {
        match source {
            Source::Installed(path) => copy_files(path, &ready, &download.files)?,
            Source::Archive(path) => unpack(path, &ready, download)?,
            Source::Missing => return Err(INVALID.into()),
        }
    }
    if !verified(&ready, pkg.entries()) {
        return Err(INVALID.into());
    }
    if !target.exists() {
        return fs::rename(ready, target).map_err(err);
    }
    let backup = staging.join("damaged");
    fs::rename(target, &backup).map_err(err)?;
    if let Err(error) = fs::rename(ready, target) {
        fs::rename(backup, target).map_err(err)?;
        return Err(err(error));
    }
    Ok(())
}

async fn prepare(
    app: &AppHandle,
    pkg: Package,
    root: PathBuf,
    mut sources: Vec<Source>,
) -> Result<(), String> {
    let base = root.parent().ok_or(INVALID)?;
    let cache = base.join("downloads");
    fs::create_dir_all(&cache).map_err(err)?;
    let stage = tempfile::tempdir_in(base).map_err(err)?;
    let total = missing_bytes(&pkg, &sources);
    let progress = Mutex::new((vec![0u64; sources.len()], 0));
    let missing: Vec<_> = sources.iter().enumerate()
        .filter_map(|(index, source)| matches!(source, Source::Missing).then_some(index))
        .collect();
    let mut downloads = stream::iter(missing.into_iter().map(|index| {
        let download = &pkg.downloads[index];
        let path = stage.path().join(index.to_string());
        let progress = &progress;
        async move {
            let part = json!({"name":download.url.rsplit('/').next(),"sha256":download.sha256,"bytes":download.bytes});
            let result = crate::runtimes::download_component(app, &download.url, &path, &part, |current, _| {
                let (active, last) = &mut *progress.lock().unwrap();
                active[index] = current;
                let percent = active.iter().sum::<u64>().saturating_mul(99) / total;
                if percent != *last {
                    *last = percent;
                    let _ = app.emit("game:component-progress", [percent]);
                }
            }).await;
            (index, path, result)
        }
    })).buffer_unordered(2);
    let mut failure = None;
    while let Some((index, path, result)) = downloads.next().await {
        let archive = cache.join(&pkg.downloads[index].sha256);
        match result {
            Ok(()) => match tokio::fs::rename(path, &archive).await {
                Ok(()) => sources[index] = Source::Archive(archive),
                Err(error) => { failure.get_or_insert_with(|| err(error)); }
            },
            Err(reason) => {
                failure.get_or_insert_with(|| if reason == "checksumMismatch" { INVALID } else { FAILED }.into());
            }
        }
    }
    drop(downloads);
    if let Some(error) = failure {
        return Err(error);
    }

    let resources = resources(app)?;
    tokio::task::spawn_blocking(move || {
        install(&resources, &root, &pkg, &sources, stage.path())?;
        for source in sources {
            if let Source::Archive(path) = source {
                let _ = fs::remove_file(path);
            }
        }
        Ok(())
    })
    .await
    .map_err(err)?
}

pub(super) async fn ensure(app: &AppHandle, include_unity_libraries: bool) -> Result<(), String> {
    let _guard = INSTALL.lock().await;
    let (mut pkg, root) = package(app)?;
    let bundled = crate::runtimes::bundle_dir(app).map(|_| resources(app)).transpose()?;
    if bundled.is_some() && !include_unity_libraries {
        pkg.defer_unity_libraries();
    }
    let (pkg, root, sources) = tokio::task::spawn_blocking(move || {
        let sources = if verified(&root, pkg.entries())
            || bundled.as_deref().is_some_and(|root| verified(root, pkg.entries())) {
            None
        } else {
            root.parent().map(|base| available_sources(&pkg, base, bundled.as_deref()))
        };
        (pkg, root, sources)
    })
    .await
    .map_err(err)?;
    let Some(sources) = sources else {
        return Ok(());
    };
    let _ = app.emit("game:component-progress", [0]);
    let result = prepare(app, pkg, root, sources).await;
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
