//! Serve one exported game to the system browser, outside the Tauri webview.
use super::{err, offline::linked};
use axum::{
    body::Body,
    extract::{Path as RoutePath, State},
    http::{header, HeaderMap, Response, StatusCode},
    routing::get,
    Router,
};
use serde_json::Value;
use std::{
    fs::{self, File},
    net::{Ipv4Addr, TcpListener},
    path::{Component, Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri_plugin_opener::OpenerExt;
use tokio::{
    io::{AsyncReadExt, AsyncSeekExt},
    sync::oneshot,
};

static SERVER: Mutex<Option<oneshot::Sender<()>>> = Mutex::new(None);

pub(super) fn stop() {
    SERVER.lock().unwrap_or_else(|e| e.into_inner()).take();
}

struct Game {
    root: PathBuf,
    entry: String,
    host: String,
    activity: Mutex<Instant>,
}

fn mime(path: &str) -> Option<&'static str> {
    if path.eq_ignore_ascii_case("index.html") {
        return Some("text/html; charset=utf-8");
    }
    Some(
        match path.rsplit_once('.')?.1.to_ascii_lowercase().as_str() {
            "js" | "mjs" => "text/javascript; charset=utf-8",
            "css" => "text/css; charset=utf-8",
            "wasm" => "application/wasm",
            "json" | "gltf" => "application/json",
            "webmanifest" => "application/manifest+json",
            "xml" => "application/xml",
            "txt" | "csv" | "tsv" | "fnt" | "vtt" | "ks" | "tjs" => "text/plain; charset=utf-8",
            "pck" | "data" | "bin" | "unityweb" | "glb" | "rpgmvp" | "rpgmvo" | "rpgmvm" => {
                "application/octet-stream"
            }
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "webp" => "image/webp",
            "gif" => "image/gif",
            "svg" => "image/svg+xml",
            "ico" => "image/x-icon",
            "avif" => "image/avif",
            "woff" => "font/woff",
            "woff2" => "font/woff2",
            "ttf" => "font/ttf",
            "otf" => "font/otf",
            "ogg" | "opus" => "audio/ogg",
            "mp3" => "audio/mpeg",
            "m4a" => "audio/mp4",
            "flac" => "audio/flac",
            "wav" => "audio/wav",
            "aac" => "audio/aac",
            "webm" => "video/webm",
            "mp4" => "video/mp4",
            "ogv" => "video/ogg",
            _ => return None,
        },
    )
}

fn asset(root: &Path, relative: &Path) -> Option<File> {
    let mut path = root.to_owned();
    for part in relative.components() {
        let Component::Normal(name) = part else {
            return None;
        };
        let text = name.to_str()?;
        if text.starts_with('.')
            || text.ends_with([' ', '.'])
            || text.contains([':', '\\'])
            || text.chars().any(char::is_control)
        {
            return None;
        }
        path.push(name);
        let info = path.symlink_metadata().ok()?;
        if linked(&info) || !(info.is_file() || info.is_dir()) {
            return None;
        }
    }
    if !path.canonicalize().ok()?.starts_with(root) {
        return None;
    }
    let file = File::open(&path).ok()?;
    let meta = file.metadata().ok()?;
    if !meta.is_file() || linked(&meta) {
        return None;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let current = path.symlink_metadata().ok()?;
        if meta.nlink() != 1 || meta.ino() != current.ino() || meta.dev() != current.dev() {
            return None;
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::{ffi::OsStringExt, io::AsRawHandle};
        use windows_sys::Win32::Storage::FileSystem::{
            GetFileInformationByHandle, GetFinalPathNameByHandleW, BY_HANDLE_FILE_INFORMATION,
        };
        let mut info = BY_HANDLE_FILE_INFORMATION::default();
        let mut buf = vec![0u16; 32768];
        // Check the open handle as well, in case a directory changed during traversal.
        let handle = file.as_raw_handle();
        let len = unsafe {
            if GetFileInformationByHandle(handle, &mut info) == 0 || info.nNumberOfLinks != 1 {
                return None;
            }
            GetFinalPathNameByHandleW(handle, buf.as_mut_ptr(), buf.len() as u32, 0) as usize
        };
        if len == 0
            || len >= buf.len()
            || !PathBuf::from(std::ffi::OsString::from_wide(&buf[..len])).starts_with(root)
        {
            return None;
        }
    }
    Some(file)
}

// A single HTTP byte range is sufficient for browser audio and video seeking.
fn range(value: &str, size: u64) -> Option<(u64, u64)> {
    let (a, b) = value.strip_prefix("bytes=")?.split_once('-')?;
    let start = if a.is_empty() {
        size.saturating_sub(b.parse().ok()?)
    } else {
        a.parse().ok()?
    };
    let end = if a.is_empty() || b.is_empty() {
        size
    } else {
        b.parse::<u64>().ok()?.saturating_add(1).min(size)
    };
    (start < end).then_some((start, end))
}

async fn serve(
    State(game): State<Arc<Game>>,
    RoutePath(path): RoutePath<String>,
    headers: HeaderMap,
) -> Result<Response<Body>, StatusCode> {
    let missing = StatusCode::NOT_FOUND;
    if headers.get(header::HOST).and_then(|h| h.to_str().ok()) != Some(game.host.as_str())
        || path.contains('\\')
        || path
            .split('/')
            .any(|part| part.is_empty() || part.starts_with('.'))
    {
        return Err(missing);
    }
    *game.activity.lock().map_err(|_| missing)? = Instant::now();
    let content_type = mime(if path == game.entry {
        "index.html"
    } else {
        &path
    })
    .ok_or(missing)?;
    let file = tokio::task::spawn_blocking(move || asset(&game.root, Path::new(&path)))
        .await
        .map_err(|_| missing)?
        .ok_or(missing)?;
    let size = file.metadata().map_err(|_| missing)?.len();
    let mut file = tokio::fs::File::from_std(file);
    let mut response = Response::builder()
        .header(header::CONTENT_TYPE, content_type)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CACHE_CONTROL, "no-store")
        .header("referrer-policy", "no-referrer")
        .header("x-content-type-options", "nosniff")
        .header("cross-origin-opener-policy", "same-origin")
        .header("cross-origin-embedder-policy", "require-corp")
        .header("cross-origin-resource-policy", "same-origin")
        .header("content-security-policy", "default-src 'self' blob: data:; script-src 'self' blob: 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'");
    let length = if let Some(value) = headers.get(header::RANGE) {
        let Some((start, end)) = value.to_str().ok().and_then(|v| range(v, size)) else {
            return response
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(header::CONTENT_RANGE, format!("bytes */{size}"))
                .body(Body::empty())
                .map_err(|_| missing);
        };
        file.seek(std::io::SeekFrom::Start(start))
            .await
            .map_err(|_| missing)?;
        response = response.status(StatusCode::PARTIAL_CONTENT).header(
            header::CONTENT_RANGE,
            format!("bytes {start}-{}/{size}", end - 1),
        );
        end - start
    } else {
        size
    };
    let stream = futures_util::stream::try_unfold(file.take(length), |mut reader| async move {
        let mut data = vec![0; 64 * 1024];
        let n = reader.read(&mut data).await?;
        data.truncate(n);
        Ok::<_, std::io::Error>((n != 0).then_some((data, reader)))
    });
    response
        .header(header::CONTENT_LENGTH, length)
        .body(Body::from_stream(stream))
        .map_err(|_| missing)
}

fn server(
    dir: &Path,
    entry: &Path,
) -> Result<(TcpListener, Router, tauri::Url, Arc<Game>), String> {
    let relative = entry.strip_prefix(dir).unwrap_or(entry);
    if !relative
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("html"))
        || linked(&fs::symlink_metadata(dir).map_err(err)?)
    {
        return Err("invalidGamePath".into());
    }
    let root = dir.canonicalize().map_err(err)?;
    asset(&root, relative).ok_or("invalidGamePath")?;
    let entry = relative
        .to_str()
        .ok_or("invalidGamePath")?
        .replace('\\', "/");
    let socket = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).map_err(err)?;
    socket.set_nonblocking(true).map_err(err)?;
    let host = socket.local_addr().map_err(err)?.to_string();
    let token = uuid::Uuid::new_v4().simple();
    let mut url = tauri::Url::parse(&format!("http://{host}/{token}")).map_err(err)?;
    url.path_segments_mut()
        .map_err(|_| "invalidGamePath")?
        .extend(entry.split('/'));
    let router = Router::new().route(&format!("/{token}/{{*path}}"), get(serve));
    let game = Arc::new(Game {
        root,
        host,
        entry,
        activity: Mutex::new(Instant::now()),
    });
    Ok((socket, router.with_state(game.clone()), url, game))
}

pub(super) fn launch(app: &tauri::AppHandle, dir: &Path, entry: &Path) -> crate::Reply {
    let (socket, router, url, _) = server(dir, entry)?;
    let runtime = tauri::async_runtime::handle();
    let listener = {
        let _guard = runtime.inner().enter();
        tokio::net::TcpListener::from_std(socket).map_err(err)?
    };
    let (shutdown, closed) = oneshot::channel();
    runtime.spawn(async move {
        let _ = axum::serve(listener, router)
            .with_graceful_shutdown(async {
                let _ = closed.await;
            })
            .await;
    });
    app.opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(err)?;
    *SERVER.lock().map_err(err)? = Some(shutdown);
    Ok(Value::Null)
}

pub(super) fn launch_exported(dir: &Path, entry: &Path) -> Result<(), String> {
    if !dir.is_absolute() || !entry.is_absolute() || entry.strip_prefix(dir).is_err() {
        return Err("invalidGamePath".into());
    }
    let (socket, router, url, game) = server(dir, entry)?;
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(err)?;
    runtime.block_on(async move {
        let listener = tokio::net::TcpListener::from_std(socket).map_err(err)?;
        tauri_plugin_opener::open_url(url.as_str(), None::<&str>).map_err(err)?;
        axum::serve(listener, router)
            .with_graceful_shutdown(async move {
                loop {
                    tokio::time::sleep(Duration::from_secs(60)).await;
                    if game
                        .activity
                        .lock()
                        .map_err(err)
                        .is_ok_and(|activity| activity.elapsed() >= Duration::from_secs(1800))
                    {
                        break;
                    }
                }
            })
            .await
            .map_err(err)
    })
}
