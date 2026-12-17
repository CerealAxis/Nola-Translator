use crate::{read_json, valid_id, Desktop};
use std::{
    fs::File,
    io::{Read, Seek, SeekFrom},
};
use tauri::{
    http::{Request, Response},
    AppHandle, Manager,
};

pub fn ffmpeg(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let name = if cfg!(windows) {
        "ffmpeg.exe"
    } else {
        "ffmpeg"
    };
    Ok(if cfg!(debug_assertions) {
        std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .join("node_modules/ffmpeg-static")
            .join(name)
    } else {
        app.path()
            .resource_dir()
            .map_err(|error| error.to_string())?
            .join("media")
            .join(name)
    })
}

pub fn serve(app: &AppHandle, req: Request<Vec<u8>>) -> Response<Vec<u8>> {
    match audio(app, &req) {
        Ok(response) => response,
        Err(code) => Response::builder().status(code).body(vec![]).unwrap(),
    }
}

fn audio(app: &AppHandle, req: &Request<Vec<u8>>) -> Result<Response<Vec<u8>>, u16> {
    let path = if cfg!(windows) {
        let encoded = req.uri().path().trim_start_matches('/');
        url::form_urlencoded::parse(encoded.as_bytes())
            .next()
            .ok_or(404u16)?
            .0
            .to_string()
    } else {
        req.uri().path().trim_start_matches('/').replace("%2F", "/")
    };
    let parts = path.split('/').collect::<Vec<_>>();
    let file = if let ["video", token] = parts.as_slice() {
        crate::video::media(token).ok_or(404u16)?
    } else {
        let ["local", id, name] = parts.as_slice() else {
            return Err(404);
        };
        if !valid_id(id) || !matches!(*name, "audio.mp3" | "audio.wav") {
            return Err(404);
        }
        let root = app.state::<Desktop>().root.join("meetings");
        let dir = root.join(id);
        let meta = read_json(&dir.join("meeting.json"));
        if meta["audioFile"] != *name || meta["meetingId"] != *id {
            return Err(404);
        }
        let file = dir.join(name).canonicalize().map_err(|_| 404u16)?;
        if !file.starts_with(root.canonicalize().map_err(|_| 404u16)?) {
            return Err(404);
        }
        file
    };
    let mime = match file
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "mkv" => "video/x-matroska",
        _ => "video/mp4",
    };
    let mut file = File::open(file).map_err(|_| 404u16)?;
    let total = file.metadata().map_err(|_| 404u16)?.len();
    if total == 0 {
        return Err(416);
    }
    let range = req.headers().get("range").and_then(|h| h.to_str().ok());
    let mut builder = Response::builder()
        .header("Accept-Ranges", "bytes")
        .header("Content-Type", mime);
    let mut len = total;
    if let Some(raw) = range {
        let (from, to) = raw
            .strip_prefix("bytes=")
            .and_then(|r| r.split_once('-'))
            .ok_or(416u16)?;
        let start = if from.is_empty() {
            total.saturating_sub(to.parse().map_err(|_| 416u16)?)
        } else {
            from.parse().map_err(|_| 416u16)?
        };
        let end = if from.is_empty() || to.is_empty() {
            total - 1
        } else {
            to.parse::<u64>().map_err(|_| 416u16)?.min(total - 1)
        };
        if start > end {
            return Err(416);
        }
        let end = end.min(start.saturating_add(4 * 1024 * 1024 - 1));
        file.seek(SeekFrom::Start(start)).map_err(|_| 416u16)?;
        len = end - start + 1;
        builder = builder
            .status(206)
            .header("Content-Range", format!("bytes {start}-{end}/{total}"));
    }
    let mut bytes = Vec::new();
    if req.method() != "HEAD" {
        file.take(len).read_to_end(&mut bytes).map_err(|_| 500u16)?;
    }
    builder
        .header("Content-Length", len)
        .body(bytes)
        .map_err(|_| 500)
}
