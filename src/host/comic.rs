use crate::{engine, Reply};
use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::{Method, RequestBuilder};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::Write,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{
    ipc::{InvokeBody, Request},
    AppHandle, Emitter, Manager, WebviewWindow,
};
use tauri_plugin_dialog::DialogExt;
use tempfile::TempDir;
use tokio::io::AsyncWriteExt;
use uuid::Uuid;

const IMPORT_LIMIT: u64 = 512 * 1024 * 1024;
static SEQUENCE: AtomicU64 = AtomicU64::new(0);

fn message(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn id(value: &Value) -> Result<Uuid, String> {
    Uuid::parse_str(value.as_str().ok_or("invalidId")?).map_err(|_| "invalidId".into())
}

fn publish(app: &AppHandle, project: Option<&Value>) {
    let mut event = json!({"sequence": SEQUENCE.fetch_add(1, Ordering::Relaxed) + 1});
    if let Some(value) = project {
        event["projectId"] = value.clone();
    }
    let _ = app.emit_to("main", "comic:changed", [event]);
}

async fn request(app: &AppHandle, method: Method, route: &str) -> Result<RequestBuilder, String> {
    Ok(engine::backend(app, method, &format!("comics/{route}"))
        .await?
        .timeout(Duration::from_secs(300)))
}
async fn data(req: RequestBuilder) -> Reply {
    let mut body = engine::response(req).await?;
    if body["success"] != true || body.get("data").is_none() {
        return Err(body["code"]
            .as_str()
            .unwrap_or("comicInvalidResponse")
            .into());
    }
    Ok(body["data"].take())
}
async fn get(app: &AppHandle, route: &str) -> Reply {
    data(request(app, Method::GET, route).await?).await
}
async fn post(app: &AppHandle, route: &str, body: &Value) -> Reply {
    data(request(app, Method::POST, route).await?.json(body)).await
}
async fn binary(req: RequestBuilder) -> Result<reqwest::Response, String> {
    let res = req.send().await.map_err(message)?;
    if res.status().is_success() {
        return Ok(res);
    }
    let fallback = format!("comicHttp{}", res.status().as_u16());
    let body = res.json::<Value>().await.unwrap_or_default();
    Err(body["detail"]
        .as_str()
        .or(body["code"].as_str())
        .unwrap_or(&fallback)
        .into())
}

struct Upload {
    _directory: TempDir,
    paths: Vec<PathBuf>,
    remaining: Vec<u64>,
    updated: Instant,
}
type Uploads = Mutex<HashMap<Uuid, Upload>>;

fn begin_import(app: &AppHandle, input: &Value) -> Reply {
    let files = input
        .as_array()
        .filter(|files| (1..=1000).contains(&files.len()))
        .ok_or("invalidFile")?;
    let directory = tempfile::Builder::new()
        .prefix("nola-comic-")
        .tempdir()
        .map_err(message)?;
    let mut paths = vec![];
    let mut remaining = vec![];
    let mut budget = IMPORT_LIMIT;
    for (index, file) in files.iter().enumerate() {
        let size = file["size"].as_u64().ok_or("invalidFile")?;
        budget = budget.checked_sub(size).ok_or("comicImportTooLarge")?;
        let name = file["name"]
            .as_str()
            .and_then(|s| s.rsplit(['/', '\\']).next())
            .filter(|s| {
                !matches!(*s, "" | "." | "..")
                    && !s.contains([':', '\0'])
                    && s.chars().count() <= 512
            })
            .ok_or("invalidFile")?;
        let dir = directory.path().join(index.to_string());
        std::fs::create_dir(&dir).map_err(message)?;
        let path = dir.join(name);
        std::fs::File::create_new(&path).map_err(message)?;
        paths.push(path);
        remaining.push(size);
    }
    app.manage(Uploads::default());
    let uploads = app.state::<Uploads>();
    let mut uploads = uploads.lock().map_err(message)?;
    uploads.retain(|_, upload| upload.updated.elapsed().as_secs() < 900);
    if uploads.len() >= 8 {
        return Err("comicImportTooLarge".into());
    }
    let token = Uuid::new_v4();
    uploads.insert(
        token,
        Upload {
            _directory: directory,
            paths,
            remaining,
            updated: Instant::now(),
        },
    );
    Ok(json!(token.to_string()))
}

// Raw chunks avoid expanding large drag-and-drop imports into JSON arrays.
#[tauri::command]
pub async fn stage(window: WebviewWindow, request: Request<'_>) -> Result<(), String> {
    if window.label() != "main" {
        return Err("INVALID_SENDER".into());
    }
    let _data = crate::data::access()?;
    let header = |key| {
        request
            .headers()
            .get(key)
            .and_then(|s| s.to_str().ok())
            .ok_or("invalidFile")
    };
    let token = Uuid::parse_str(header("x-upload")?).map_err(message)?;
    let index = header("x-file")?.parse::<usize>().map_err(message)?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("invalidFile".into());
    };
    let uploads = window.try_state::<Uploads>().ok_or("invalidFile")?;
    let mut uploads = uploads.lock().map_err(message)?;
    let upload = uploads.get_mut(&token).ok_or("invalidFile")?;
    let remaining = upload.remaining.get_mut(index).ok_or("invalidFile")?;
    *remaining = remaining
        .checked_sub(bytes.len() as u64)
        .ok_or("comicImportTooLarge")?;
    let mut file = std::fs::OpenOptions::new()
        .append(true)
        .open(&upload.paths[index])
        .map_err(message)?;
    file.write_all(bytes).map_err(message)?;
    upload.updated = Instant::now();
    Ok(())
}

fn take_upload(app: &AppHandle, token: &Value) -> Result<Upload, String> {
    let uploads = app.try_state::<Uploads>().ok_or("invalidFile")?;
    let mut guard = uploads.lock().map_err(message)?;
    guard
        .remove(&id(token)?)
        .ok_or_else(|| "invalidFile".into())
}

async fn import(app: &AppHandle, raw: &Value, token: Option<&Value>) -> Reply {
    let mut options = raw.as_object().ok_or("invalidDocument")?.clone();
    let upload = token.map(|t| take_upload(app, t)).transpose()?;
    let paths = if let Some(upload) = &upload {
        if upload.remaining.iter().any(|size| *size != 0) {
            return Err("invalidFile".into());
        }
        upload.paths.clone()
    } else {
        let picker = app.dialog().file();
        let files = if raw["kind"] == "folder" {
            picker.blocking_pick_folder().map(|dir| vec![dir])
        } else {
            picker
                .add_filter(
                    "Comic",
                    &[
                        "png", "jpg", "jpeg", "webp", "gif", "bmp", "tif", "tiff", "zip", "cbz",
                        "pdf", "epub", "mobi", "azw", "azw3",
                    ],
                )
                .blocking_pick_files()
        };
        let Some(files) = files.filter(|items| !items.is_empty()) else {
            return Ok(Value::Null);
        };
        files
            .into_iter()
            .map(|file| file.into_path().map_err(message))
            .collect::<Result<Vec<_>, _>>()?
    };
    options.insert("paths".into(), json!(paths));
    post(app, "books/import", &Value::Object(options)).await
}

async fn export(app: &AppHandle, raw: &Value) -> Reply {
    let project = id(&raw["projectId"])?;
    let extension = match raw["kind"].as_str() {
        Some("images") => "zip",
        Some("labelplus") => "txt",
        Some(ext @ ("png" | "jpg" | "cbz" | "pdf" | "json")) => ext,
        _ => return Err("invalidDocument".into()),
    };
    let book = get(app, &format!("books/{project}")).await?;
    let title = book["title"]
        .as_str()
        .unwrap_or("Comic")
        .replace(['<', '>', ':', '"', '/', '\\', '|', '?', '*'], "_");
    let root = &app.state::<crate::Desktop>().root;
    let path = if cfg!(debug_assertions)
        && std::env::var_os("NOLA_DEV_DATA_ROOT").as_deref() == Some(root.as_os_str())
        && std::env::var("NOLA_E2E_COMIC_EXPORT").as_deref() == Ok("1")
    {
        root.join(format!("translated.{extension}"))
    } else {
        let picker = app
            .dialog()
            .file()
            .set_file_name(format!("{title}.{extension}"))
            .add_filter(extension.to_uppercase(), &[extension]);
        let Some(path) = picker.blocking_save_file() else {
            return Ok(json!(false));
        };
        path.into_path().map_err(message)?
    };
    let mut options = raw.as_object().ok_or("invalidDocument")?.clone();
    options.remove("projectId");
    let req = request(app, Method::POST, &format!("books/{project}/export"))
        .await?
        .json(&options);
    let mut response = binary(req).await?;
    let temp =
        tempfile::NamedTempFile::new_in(path.parent().ok_or("invalidFile")?).map_err(message)?;
    let (file, temporary) = temp.into_parts();
    let mut writer = tokio::fs::File::from_std(file);
    while let Some(chunk) = response.chunk().await.map_err(message)? {
        writer.write_all(&chunk).await.map_err(message)?;
    }
    writer.flush().await.map_err(message)?;
    writer.sync_all().await.map_err(message)?;
    drop(writer);
    temporary.persist(path).map_err(message)?;
    Ok(json!(true))
}

async fn image(app: &AppHandle, raw: &Value) -> Reply {
    let project = id(&raw["projectId"])?;
    let page = id(&raw["pageId"])?;
    let Some(kind @ ("source" | "clean" | "rendered")) = raw["kind"].as_str() else {
        return Err("invalidImageKind".into());
    };
    let mut req = request(
        app,
        Method::GET,
        &format!("books/{project}/pages/{page}/{kind}"),
    )
    .await?;
    if let Some(pixels) = raw.get("maxPixels") {
        let n = pixels
            .as_u64()
            .filter(|n| (10000..=12000000).contains(n))
            .ok_or("invalidImageSize")?;
        req = req.query(&[("max_pixels", n)]);
    }
    let bytes = binary(req).await?.bytes().await.map_err(message)?;
    Ok(Value::String(format!(
        "data:image/png;base64,{}",
        STANDARD.encode(bytes)
    )))
}

async fn font(app: &AppHandle, raw: &Value) -> Reply {
    let family = raw
        .as_str()
        .map(str::trim)
        .filter(|f| (1..=200).contains(&f.chars().count()))
        .ok_or("invalidFont")?;
    let req = request(app, Method::GET, "fonts/file")
        .await?
        .query(&[("family", family)]);
    let mut response = binary(req).await?;
    let mut bytes = vec![];
    while let Some(chunk) = response.chunk().await.map_err(message)? {
        if bytes.len() + chunk.len() > 40 * 1024 * 1024 {
            return Err("fontTooLarge".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(Value::String(format!(
        "data:font/otf;base64,{}",
        STANDARD.encode(bytes)
    )))
}

async fn job(app: &AppHandle, raw: &Value, body: &Value) -> Reply {
    let path = raw.as_str().ok_or("invalidJob")?;
    let parts = path.split('/').collect::<Vec<_>>();
    let route = match parts.as_slice() {
        ["", "jobs", action @ ("claim" | "interrupt")] => format!("jobs/{action}"),
        ["", "jobs", job_id, action @ ("prepare" | "complete")] => format!(
            "jobs/{}/{action}",
            Uuid::parse_str(job_id).map_err(message)?
        ),
        _ => return Err("invalidJob".into()),
    };
    let result = post(app, &route, body).await?;
    if !result.is_null() && (route.ends_with("/claim") || route.ends_with("/complete")) {
        publish(app, None);
    }
    Ok(result)
}

pub async fn handle(app: &AppHandle, _root: &Path, channel: &str, args: &[Value]) -> Reply {
    let raw = args.first().unwrap_or(&Value::Null);
    let result = match channel {
        "comic:list" => return get(app, "books").await,
        "comic:open" => return get(app, &format!("books/{}", id(raw)?)).await,
        "comic:quick" => return post(app, "workspaces/quick", &json!({})).await,
        "comic:save-quick" => post(app, &format!("books/{}/save", id(raw)?), &json!({})).await?,
        "comic:edit" => {
            let mut doc = raw.as_object().ok_or("invalidDocument")?.clone();
            let project = id(&doc.remove("projectId").unwrap_or_default())?;
            post(
                app,
                &format!("books/{project}/document"),
                &Value::Object(doc),
            )
            .await?
        }
        "comic:delete" | "comic:restore" => {
            let ids = raw
                .as_array()
                .filter(|ids| (1..=1000).contains(&ids.len()))
                .ok_or("invalidId")?;
            for value in ids {
                id(value)?;
            }
            let route = if channel == "comic:delete" {
                "books/delete"
            } else {
                "books/restore"
            };
            post(app, route, &json!({"projectIds":ids})).await?;
            publish(app, None);
            return Ok(Value::Null);
        }
        "comic:run" => post(app, "jobs", raw).await?,
        "comic:tasks" => return get(app, "jobs").await,
        "comic:task-control" => {
            post(
                app,
                &format!("jobs/{}/control", id(&raw["id"])?),
                &json!({"action":raw["action"]}),
            )
            .await?
        }
        "comic:job" => return job(app, raw, args.get(1).ok_or("invalidJob")?).await,
        "comic:image" => return image(app, raw).await,
        "comic:fonts" => return get(app, "fonts").await,
        "comic:read-font" => return font(app, raw).await,
        "comic:begin-import" => return begin_import(app, raw),
        "comic:discard-import" => {
            let _ = take_upload(app, raw);
            return Ok(Value::Null);
        }
        "comic:import" => import(app, raw, args.get(1)).await?,
        "comic:export" => return export(app, raw).await,
        _ => return Err("invalidComicCommand".into()),
    };
    if !result.is_null() {
        publish(app, result.get("bookId").or_else(|| result.get("id")));
    }
    Ok(result)
}
