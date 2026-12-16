//! Adopt the ONNX wheel shipped inside the old Windows engine without exposing its site-packages.
use super::*;
use sha2::{Digest, Sha256};
use std::fs;

const ID: &str = "onnx-directml-1-24-4";
const DIST: &str = "onnxruntime_directml-1.24.4.dist-info";
const MEMBERS: &str = "fe44ada97558c97f07f8051cf5d09d49060441858626122e36e8ecc5f264badc";
// SHA-256 of sorted "<wheel member>:<hex SHA-256>" lines joined with LF, excluding RECORD.
// Computed from the catalog's f2ecb68b… wheel. pip rewrites RECORD and adds local files.
const SEAL: &str = "83c7c0945e3c868d7b8ad9b06f6ddfc3478ae0def53b96a5f1f23518404ea148";
static LOCK: Mutex<()> = Mutex::new(());

fn copy(source: &Path, target: &Path) -> Result<()> {
    let record = source.join(DIST).join("RECORD");
    if !record
        .symlink_metadata()
        .is_ok_and(|m| m.is_file() && m.len() < 1024 * 1024)
    {
        return Err("missingFiles".into());
    }
    let manifest = fs::read_to_string(record).map_err(err)?;
    let mut names: Vec<_> = manifest
        .lines()
        .filter_map(|line| line.split_once(',').map(|v| v.0))
        .filter(|s| {
            s.starts_with("onnxruntime/") && !s.contains("/__pycache__/")
                || s.strip_prefix(DIST).is_some_and(|tail| {
                    matches!(
                        tail,
                        "/entry_points.txt" | "/top_level.txt" | "/METADATA" | "/WHEEL"
                    )
                })
        })
        .collect();
    names.sort_unstable();
    // Only open paths from the pinned wheel, even if the previous RECORD has been modified.
    if format!("{:x}", Sha256::digest(names.join("\n"))) != MEMBERS {
        return Err("invalidPackage".into());
    }
    let mut entries = Vec::with_capacity(names.len());
    let mut total = 0;
    for name in names {
        let src = source.join(name);
        let dst = target.join(name);
        if !src.symlink_metadata().is_ok_and(|m| m.is_file()) {
            return Err("invalidPackage".into());
        }
        fs::create_dir_all(dst.parent().ok_or("invalidPackage")?).map_err(err)?;
        let mut output = fs::File::create_new(&dst).map_err(err)?;
        let mut file = fs::File::open(&src).map_err(err)?;
        use std::io::Read;
        total +=
            std::io::copy(&mut file.by_ref().take(256 * 1024 * 1024), &mut output).map_err(err)?;
        if total >= 256 * 1024 * 1024 {
            return Err("invalidPackage".into());
        }
        drop(output);
        let mut hash = Sha256::new();
        std::io::copy(&mut fs::File::open(&dst).map_err(err)?, &mut hash).map_err(err)?;
        entries.push(format!("{name}:{:x}", hash.finalize()));
    }
    if format!("{:x}", Sha256::digest(entries.join("\n"))) != SEAL {
        return Err("checksumMismatch".into());
    }
    Ok(())
}

pub(super) fn adopt(dir: &Path, item: &Value) -> Option<PathBuf> {
    if !cfg!(windows)
        || item["managed"] == true
        || item["status"] != "ready"
        || (item["id"] != ID && (item["backend"] != "directml" || item["version"] != "1.24.4"))
    {
        return None;
    }
    let entry = catalog::entry(ID).ok()?;
    let _lock = LOCK.lock().ok()?;
    let dest = dir.join(ID);
    if entry.owned(&dest) {
        return Some(dest);
    }
    if dest.exists() || dir.join(format!("bundled-{ID}.disabled")).is_file() {
        return None;
    }
    let previous = PathBuf::from(item["path"].as_str()?);
    let mut sources = vec![];
    if previous.is_absolute()
        && matches!(previous.components().next(), Some(std::path::Component::Prefix(p)) if matches!(p.kind(), std::path::Prefix::Disk(_)))
        && (previous.ends_with("engine/dist/NolaPythonEngine/Lib/site-packages")
            || previous.ends_with("resources/engine/Lib/site-packages"))
    {
        sources.push(previous);
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(folder) = exe.parent() {
            let mut old = folder.as_os_str().to_owned();
            old.push(".nola-runtime-migration");
            let staged = PathBuf::from(old);
            if staged.join("ready").is_file() {
                sources.push(staged.join("onnx"))
            }
        }
    }
    for source in sources {
        if !source.join(DIST).is_dir() {
            continue;
        }
        fs::create_dir_all(dir).ok()?;
        let staging = tempfile::Builder::new()
            .prefix("staging-onnx-")
            .tempdir_in(dir)
            .ok()?;
        if copy(&source, staging.path()).is_err() {
            continue;
        }
        let marker = json!({"id":ID,"kind":"onnx","backend":"directml","version":"1.24.4","sha256":entry.parts[0]["sha256"]});
        fs::write(
            staging.path().join("runtime-installed.json"),
            marker.to_string(),
        )
        .ok()?;
        fs::rename(staging.path(), &dest).ok()?;
        return Some(dest);
    }
    None
}
