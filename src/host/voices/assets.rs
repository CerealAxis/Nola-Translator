use super::*;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use sha2::{Digest, Sha256};
use std::io::Write;
use tauri_plugin_dialog::DialogExt;

const MAX: usize = 32 * 1024 * 1024;
const INVALID: &str = "ASSET_INVALID";
fn sha(data: &[u8]) -> String {
    format!("{:x}", Sha256::digest(data))
}
pub(super) fn decode(s: &str) -> Result<Vec<u8>, String> {
    let data = s.split_once(',').map(|(_, body)| body).unwrap_or(s);
    if data.len() > MAX * 4 / 3 + 4 {
        return Err(INVALID.into());
    }
    BASE64.decode(data).map_err(|_| INVALID.into())
}

fn inspect(data: &[u8]) -> Result<(&'static str, &'static str, f64), String> {
    if data.len() < 4 || data.len() > MAX {
        return Err(INVALID.into());
    }
    if data.len() >= 44 && &data[..4] == b"RIFF" && &data[8..12] == b"WAVE" {
        let (mut offset, mut rate, mut bytes) = (12, 0, 0);
        let read = |i: usize| u32::from_le_bytes(data[i..i + 4].try_into().unwrap()) as usize;
        while offset + 8 <= data.len() {
            let size = read(offset + 4);
            if offset + 8 + size > data.len() {
                return Err(INVALID.into());
            }
            match &data[offset..offset + 4] {
                b"fmt " if size >= 16 => rate = read(offset + 16),
                b"data" => bytes += size,
                _ => {}
            }
            offset += 8 + size + size % 2;
        }
        if rate == 0 || bytes == 0 {
            return Err(INVALID.into());
        }
        return Ok(("audio/wav", "wav", bytes as f64 / rate as f64 * 1000.));
    }
    let mut offset = 0;
    if &data[..3] == b"ID3" {
        if data.len() < 10 || data[6..10].iter().any(|b| *b > 127) {
            return Err(INVALID.into());
        }
        offset = 10
            + data[6..10]
                .iter()
                .fold(0usize, |n, b| n * 128 + *b as usize)
            + if data[5] & 16 != 0 { 10 } else { 0 };
    }
    let mut duration = 0.;
    while offset + 4 <= data.len() {
        if &data[offset..offset + 3] == b"TAG" && data.len() - offset == 128 {
            break;
        }
        let header = u32::from_be_bytes(data[offset..offset + 4].try_into().unwrap()) as usize;
        let (version, layer, bitrate, rate) = (
            header >> 19 & 3,
            header >> 17 & 3,
            header >> 12 & 15,
            header >> 10 & 3,
        );
        if header >> 21 != 0x7ff
            || version == 1
            || layer != 1
            || bitrate == 0
            || bitrate == 15
            || rate == 3
        {
            return Err(INVALID.into());
        }
        let bits = if version == 3 {
            [
                0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320,
            ][bitrate]
        } else {
            [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160][bitrate]
        } * 1000;
        let samples = [44100, 48000, 32000][rate]
            / match version {
                3 => 1,
                2 => 2,
                _ => 4,
            };
        offset += (if version == 3 { 144 } else { 72 }) * bits / samples + (header >> 9 & 1);
        if offset > data.len() {
            return Err(INVALID.into());
        }
        duration += (if version == 3 { 1152. } else { 576. }) / samples as f64 * 1000.;
    }
    if duration == 0. {
        return Err(INVALID.into());
    }
    Ok(("audio/mpeg", "mp3", duration))
}

pub(super) fn asset(db: &Connection, key: &str) -> Reply {
    db.query_row("SELECT * FROM voice_assets WHERE id=?",[key],|r|{
        let mut value=json!({"id":key,"profileId":r.get::<_,String>("profile_id")?,"role":r.get::<_,String>("role")?,
            "relativePath":r.get::<_,String>("relative_path")?,"mime":r.get::<_,String>("mime")?,
            "sha256":r.get::<_,String>("sha256")?,"bytes":r.get::<_,u64>("bytes")?,"createdAt":r.get::<_,String>("created_at")?});
        if let Some(ms)=r.get::<_,Option<f64>>("duration_ms")?{value["durationMs"]=json!(ms)}
        Ok(value)
    }).map_err(|_|INVALID.into())
}
pub(super) fn audio(db: &Connection, root: &Path, key: &str) -> Reply {
    let info = asset(db, key)?;
    let profile = id(&info["profileId"])?;
    let ext = if info["mime"] == "audio/wav" {
        "wav"
    } else {
        "mp3"
    };
    let relative = format!("{profile}/{key}.{ext}");
    let path = root.join(&relative);
    if info["relativePath"] != relative
        || path.is_symlink()
        || root.join(profile).is_symlink()
        || !path
            .canonicalize()
            .map_err(err)?
            .starts_with(root.canonicalize().map_err(err)?)
        || path.metadata().map_err(err)?.len() > MAX as u64
    {
        return Err(INVALID.into());
    }
    let data = fs::read(path).map_err(err)?;
    if info["bytes"] != data.len() || info["sha256"] != sha(&data) {
        return Err(INVALID.into());
    }
    Ok(json!(format!(
        "data:{};base64,{}",
        info["mime"].as_str().ok_or(INVALID)?,
        BASE64.encode(data)
    )))
}
pub(super) fn write(
    db: &Connection,
    root: &Path,
    profile: &str,
    role: &str,
    bytes: Vec<u8>,
) -> Reply {
    let (mime, ext, duration) = inspect(&bytes)?;
    let dir = root.join(profile);
    fs::create_dir_all(&dir).map_err(err)?;
    if dir.is_symlink()
        || !dir
            .canonicalize()
            .map_err(err)?
            .starts_with(root.canonicalize().map_err(err)?)
    {
        return Err(INVALID.into());
    }
    let key = Uuid::new_v4().to_string();
    let relative = format!("{profile}/{key}.{ext}");
    let mut file = tempfile::NamedTempFile::new_in(dir).map_err(err)?;
    file.write_all(&bytes).map_err(err)?;
    file.as_file().sync_all().map_err(err)?;
    file.persist_noclobber(root.join(&relative)).map_err(err)?;
    db.execute(
        "INSERT INTO voice_assets VALUES(?,?,?,?,?,?,?,?,?)",
        params![
            key,
            profile,
            role,
            relative,
            mime,
            sha(&bytes),
            duration,
            bytes.len(),
            now()
        ],
    )
    .map_err(err)?;
    asset(db, &key)
}
pub(super) fn import(
    app: &AppHandle,
    db: &Connection,
    root: &Path,
    key: &str,
    role: &str,
) -> Reply {
    if !matches!(role, "reference" | "sample" | "consent") {
        return Err(INVALID.into());
    }
    let Some(path) = app
        .dialog()
        .file()
        .add_filter("Audio", &["wav", "mp3"])
        .blocking_pick_file()
        .and_then(|p| p.into_path().ok())
    else {
        return Ok(Value::Null);
    };
    if path.metadata().map_err(err)?.len() > MAX as u64 {
        return Err("voiceReferenceTooLarge".into());
    }
    let info = write(db, root, key, role, fs::read(&path).map_err(err)?)?;
    Ok(
        json!({"assetId":info["id"],"mime":info["mime"],"durationMs":info["durationMs"],"fileName":path.file_name().and_then(|s|s.to_str())}),
    )
}
