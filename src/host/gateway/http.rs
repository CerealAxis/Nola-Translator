use super::*;
use axum::{
    extract::{
        DefaultBodyLimit, FromRequest, Multipart, Query, Request as HttpRequest, State,
        WebSocketUpgrade,
    },
    http::{header, HeaderValue, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use base64::engine::general_purpose::STANDARD;
use regex::Regex;
use sha2::{Digest, Sha256};

pub(super) fn router(app: AppHandle) -> Router {
    Router::new()
        .route("/v2/models", get(models))
        .route("/v2/realtime/sessions", post(ticket))
        .route("/v2/realtime", get(upgrade))
        .route("/v2/chat/completions", post(infer))
        .route("/v2/audio/speech", post(infer))
        .route("/v2/audio/transcriptions", post(infer))
        .layer(DefaultBodyLimit::max(24 * 1024 * 1024))
        .layer(middleware::from_fn(admit))
        .with_state(app)
}

pub(super) struct Error(u16, &'static str, &'static str);
type Api<T> = Result<T, Error>;
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        let (code, kind, msg) = (self.0, self.1, self.2);
        (
            StatusCode::from_u16(code).unwrap(),
            Json(json!({"error":{"message":msg,"type":kind,"code":kind}})),
        )
            .into_response()
    }
}

const INVALID: Error = Error(400, "invalid_request_error", "Invalid request");
const DENIED: Error = Error(401, "authentication_error", "Invalid API key");
const UNAVAILABLE: Error = Error(
    503,
    "capability_disabled",
    "This capability is not exposed through the public API",
);
const BUSY: Error = Error(429, "rate_limited", "Too many active requests");
const FAILED: Error = Error(
    500,
    "inference_failed",
    "Inference failed. Check the capability status in Nola.",
);
const MODEL: Error = Error(
    404,
    "model_not_found",
    "The public API only serves its configured model alias",
);

fn authorize(req: &HttpRequest) -> Api<watch::Receiver<()>> {
    let mut g = current();
    if g.snapshot["state"] != "running" || g.config["externalEnabled"] == false {
        return Err(UNAVAILABLE);
    }
    let ticket = (req.uri().path() == "/v2/realtime")
        .then(|| {
            url::form_urlencoded::parse(req.uri().query().unwrap_or_default().as_bytes())
                .find(|(name, _)| name == "ticket")
                .map(|(_, value)| value.into_owned())
        })
        .flatten();
    if let Some(ticket) = ticket {
        if g.tickets
            .remove(&ticket)
            .is_none_or(|expires| expires < now())
        {
            return Err(DENIED);
        }
    } else {
        let offered = req
            .headers()
            .get(header::AUTHORIZATION)
            .and_then(|s| s.to_str().ok())
            .and_then(|s| s.strip_prefix("Bearer "))
            .ok_or(DENIED)?;
        if g.key.is_empty() || Sha256::digest(offered) != Sha256::digest(&g.key) {
            return Err(DENIED);
        }
    }
    Ok(g.shutdown.as_ref().ok_or(UNAVAILABLE)?.subscribe())
}

async fn admit(req: HttpRequest, next: Next) -> Api<Response> {
    let origin = req
        .headers()
        .get(header::ORIGIN)
        .filter(|v| *v == "http://localhost" || *v == "http://127.0.0.1")
        .cloned();
    let mut res = if req.method() == Method::OPTIONS && origin.is_some() {
        (
            StatusCode::NO_CONTENT,
            [
                ("access-control-allow-methods", "GET, POST, OPTIONS"),
                (
                    "access-control-allow-headers",
                    "Authorization, Content-Type",
                ),
                ("access-control-max-age", "600"),
            ],
        )
            .into_response()
    } else {
        let _data = crate::data::access().map_err(|_| UNAVAILABLE)?;
        let mut cancelled = authorize(&req)?;
        tokio::select! {
            _=cancelled.changed()=>return Err(UNAVAILABLE),
            result=next.run(req)=>result,
        }
    };
    if let Some(origin) = origin {
        res.headers_mut()
            .insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin);
        res.headers_mut()
            .insert(header::VARY, HeaderValue::from_static("Origin"));
    }
    res.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(res)
}

async fn models(State(app): State<AppHandle>) -> Json<Value> {
    let _ = super::restore_direct_backend(&app).await;
    let mut data = vec![];
    for kind in ["asr", "mt", "tts"] {
        let Some(binding) = current().binding(kind) else {
            continue;
        };
        let mut model = json!({"id":format!("nola-{kind}"),"object":"model","created":0,"owned_by":"nola","capabilities":[kind]});
        if kind == "tts" {
            let voices = super::dispatch(
                &app,
                &json!({"model":binding,"kind":kind,"id":Uuid::new_v4()}),
                true,
            )
            .await
            .unwrap_or_default();
            let names: Vec<_> = voices["voices"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .collect();
            model["voices"] = json!(names);
            model["voice_inventory"] = json!(names
                .iter()
                .map(|n| json!({"id":n,"name":n}))
                .collect::<Vec<_>>());
            if voices["voiceInventory"].is_array() {
                model["voice_inventory"] = voices["voiceInventory"].clone();
            }
            let mut g = current();
            if g.snapshot["services"]["tts"]["model"] == binding {
                g.snapshot["services"]["tts"]["voices"] = model["voices"].clone();
                g.snapshot["services"]["tts"]["voiceInventory"] = model["voice_inventory"].clone();
            }
        }
        data.push(model);
    }
    Json(json!({"object":"list","data":data}))
}

async fn ticket() -> Api<Json<Value>> {
    let mut g = current();
    g.binding("asr").ok_or(UNAVAILABLE)?;
    g.tickets.retain(|_, expires| *expires >= now());
    if g.tickets.len() >= 64 {
        return Err(BUSY);
    }
    let value = secret();
    let expires = now() + 30_000;
    g.tickets.insert(value.clone(), expires);
    Ok(Json(
        json!({"client_secret":{"value":value,"expires_at":expires/1000},"url":format!("/v2/realtime?ticket={value}")}),
    ))
}

async fn upgrade(
    State(app): State<AppHandle>,
    Query(query): Query<HashMap<String, String>>,
    ws: WebSocketUpgrade,
) -> Api<Response> {
    let data = crate::data::access().map_err(|_| UNAVAILABLE)?;
    super::restore_direct_backend(&app)
        .await
        .map_err(|_| UNAVAILABLE)?;
    let g = current();
    let binding = g.binding("asr").ok_or(UNAVAILABLE)?;
    if g.snapshot["connections"].as_u64().unwrap_or_default() >= 8 {
        return Err(BUSY);
    }
    let cancelled = g.shutdown.as_ref().ok_or(UNAVAILABLE)?.subscribe();
    Ok(ws
        .max_message_size(1024 * 1024)
        .max_frame_size(1024 * 1024)
        .on_upgrade(move |client| async move {
            let _data = data;
            realtime::run(app, client, binding, query, cancelled).await;
        }))
}

fn text(value: &Value, max: usize) -> Api<&str> {
    value
        .as_str()
        .filter(|s| !s.trim().is_empty() && s.chars().count() <= max)
        .ok_or(INVALID)
}

fn translation(data: &Value, default: &str) -> Api<Value> {
    let messages = data["messages"]
        .as_array()
        .filter(|v| !v.is_empty() && v.len() <= 64)
        .ok_or(INVALID)?;
    if data.get("tools").is_some()
        || data.get("tool_choice").is_some()
        || data.get("n").is_some_and(|v| v != 1)
        || data.get("stream").is_some_and(|v| !v.is_boolean())
    {
        return Err(INVALID);
    }
    let mut instructions = String::new();
    let mut input = None;
    for m in messages {
        let content = text(&m["content"], 64000)?;
        match m["role"].as_str() {
            Some("user") => input = Some(content),
            Some("system" | "developer") => {
                instructions.push_str(content);
                instructions.push('\n');
            }
            Some("assistant") => (),
            _ => return Err(INVALID),
        }
    }
    static PROMPT: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?is)(?:translate.{0,100}?\b(?:to|into)\s+|翻译(?:成|为))([\p{L}-]+)").unwrap()
    });
    static INLINE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?is)^\s*translate\s+(?:the\s+following\s+(?:text\s+)?)?(?:from\s+[\p{L}-]+\s+)?(?:to|into)\s+([\p{L}-]+)\s*:\s*(.+)$").unwrap()
    });
    let raw = input.ok_or(INVALID)?;
    let inline = INLINE.captures(raw);
    let value = inline.as_ref().map(|m| &m[2]).unwrap_or(raw);
    let hint = PROMPT.captures(&instructions);
    let options = &data["translation_options"];
    let lang = |name: &str| {
        [
            format!("{name}_lang"),
            format!("{name}_language"),
            name.into(),
        ]
        .iter()
        .find_map(|k| options.get(k))
        .map(|v| text(v, 32))
        .transpose()
    };
    let source = lang("source")?.unwrap_or("auto");
    let target = lang("target")?
        .or_else(|| hint.as_ref().or(inline.as_ref()).map(|m| &m[1]))
        .unwrap_or(default);
    let target = match target.to_lowercase().as_str() {
        "chinese" | "中文" | "简体中文" => "zh",
        "繁体中文" => "zh-TW",
        "english" | "英文" | "英语" => "en",
        "japanese" | "日语" | "日文" => "ja",
        "korean" | "韩语" => "ko",
        "french" => "fr",
        "german" => "de",
        "spanish" => "es",
        "russian" => "ru",
        "portuguese" => "pt",
        "italian" => "it",
        "arabic" => "ar",
        _ => target,
    };
    Ok(json!({"text":value,"source":source,"target":target}))
}

async fn parse(kind: &str, req: HttpRequest) -> Api<Value> {
    if kind != "asr" {
        return Json::<Value>::from_request(req, &())
            .await
            .map(|v| v.0)
            .map_err(|e| {
                Error(
                    e.status().as_u16(),
                    "invalid_request_error",
                    "Invalid JSON body",
                )
            });
    }
    let mut form = Multipart::from_request(req, &())
        .await
        .map_err(|_| Error(415, "invalid_request_error", "Expected multipart/form-data"))?;
    let mut data = json!({});
    while let Some(field) = form.next_field().await.map_err(|_| INVALID)? {
        match field.name().unwrap_or("").to_owned().as_str() {
            "file" if field.file_name().is_some() => {
                let bytes = field.bytes().await.map_err(|_| INVALID)?;
                if bytes.is_empty() {
                    return Err(INVALID);
                }
                data["audio"] = json!(STANDARD.encode(bytes));
            }
            name @ ("model" | "language" | "response_format") => {
                data[name] = json!(field.text().await.map_err(|_| INVALID)?)
            }
            _ => (),
        }
    }
    if data["audio"].is_null() {
        return Err(INVALID);
    }
    Ok(data)
}

fn pcm(wav: &[u8]) -> Api<&[u8]> {
    if wav.get(..4) != Some(b"RIFF") || wav.get(8..12) != Some(b"WAVE") {
        return Err(FAILED);
    }
    let mut offset = 12;
    while let Some(header) = wav.get(offset..offset + 8) {
        let size = u32::from_le_bytes(header[4..].try_into().unwrap()) as usize;
        offset += 8;
        if &header[..4] == b"data" {
            return wav.get(offset..offset + size).ok_or(FAILED);
        }
        offset += size + size % 2;
    }
    Err(FAILED)
}

async fn convert_speech(app: &AppHandle, bytes: &[u8], source: &str, target: &str) -> Api<Vec<u8>> {
    use std::process::Stdio;
    use tokio::io::AsyncWriteExt;
    let mut cmd = tokio::process::Command::new(crate::media::ffmpeg(app).map_err(|_| FAILED)?);
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    let mut child = cmd
        .kill_on_drop(true)
        .args([
            "-v",
            "error",
            "-protocol_whitelist",
            "pipe",
            "-f",
            source,
            "-i",
            "pipe:0",
            "-vn",
            "-map_metadata",
            "-1",
            "-fflags",
            "+bitexact",
            "-fs",
            "50331648",
            "-f",
            target,
            "pipe:1",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| FAILED)?;
    let mut stdin = child.stdin.take().ok_or(FAILED)?;
    let write = async move { stdin.write_all(bytes).await };
    let (_, output) = tokio::time::timeout(Duration::from_secs(60), async {
        tokio::try_join!(write, child.wait_with_output())
    })
    .await
    .map_err(|_| FAILED)?
    .map_err(|_| FAILED)?;
    let mut data = output.stdout;
    if !output.status.success() || data.is_empty() || data.len() >= 48 * 1024 * 1024 {
        return Err(FAILED);
    }
    if target == "wav" {
        // FFmpeg cannot seek back to finalize the two sizes when writing to a pipe.
        if data.get(36..40) != Some(b"data") || data.len() <= 44 {
            return Err(FAILED);
        }
        let len = data.len() as u32;
        data[4..8].copy_from_slice(&(len - 8).to_le_bytes());
        data[40..44].copy_from_slice(&(len - 44).to_le_bytes());
    }
    Ok(data)
}

async fn encode(
    app: &AppHandle,
    kind: &str,
    data: &Value,
    result: &Value,
    id: &str,
) -> Api<Response> {
    if kind == "tts" {
        let format = data["response_format"].as_str().unwrap_or("mp3");
        let (mime, audio) = result["audio"]
            .as_str()
            .and_then(|s| s.split_once(','))
            .ok_or(FAILED)?;
        let source = match mime {
            "data:audio/mpeg;base64" => "mp3",
            "data:audio/wav;base64" => "wav",
            _ => return Err(FAILED),
        };
        let target = if format == "mp3" { "mp3" } else { "wav" };
        let mut bytes = STANDARD.decode(audio).map_err(|_| FAILED)?;
        if target != source {
            bytes = convert_speech(app, &bytes, source, target).await?;
        }
        let (mime, bytes) = match format {
            "pcm" => ("application/octet-stream", pcm(&bytes)?.to_vec()),
            "mp3" => ("audio/mpeg", bytes),
            _ => ("audio/wav", bytes),
        };
        return Ok(([(header::CONTENT_TYPE, mime)], bytes).into_response());
    }
    let content = result["text"].as_str().unwrap_or("");
    if kind == "asr" {
        return Ok(if data["response_format"] == "text" {
            content.to_owned().into_response()
        } else {
            Json(json!({"text":content})).into_response()
        });
    }
    let mut chat = json!({"id":format!("chatcmpl-{id}"),"object":"chat.completion","created":now()/1000,"model":"nola-mt",
        "choices":[{"index":0,"message":{"role":"assistant","content":content},"finish_reason":"stop"}]});
    if data["stream"] == true {
        chat["object"] = json!("chat.completion.chunk");
        chat["choices"] = json!([{"index":0,"delta":{"role":"assistant","content":content},"finish_reason":null}]);
        let first = chat.to_string();
        chat["choices"] = json!([{"index":0,"delta":{},"finish_reason":"stop"}]);
        return Ok((
            [(header::CONTENT_TYPE, "text/event-stream")],
            format!("data: {first}\n\ndata: {chat}\n\ndata: [DONE]\n\n"),
        )
            .into_response());
    }
    Ok(Json(chat).into_response())
}

async fn infer(State(app): State<AppHandle>, req: HttpRequest) -> Api<Response> {
    let kind = match req.uri().path() {
        "/v2/audio/speech" => "tts",
        "/v2/chat/completions" => "mt",
        _ => "asr",
    };
    let data = tokio::time::timeout(Duration::from_secs(30), parse(kind, req))
        .await
        .map_err(|_| INVALID)??;
    super::restore_direct_backend(&app)
        .await
        .map_err(|_| UNAVAILABLE)?;
    let model = current().binding(kind).ok_or(UNAVAILABLE)?;
    let requested = data["model"].as_str().unwrap_or("");
    if !requested.is_empty()
        && requested != kind
        && requested != format!("nola-{kind}")
        && requested != model
        && format!("resource:{requested}") != model
    {
        return Err(MODEL);
    }
    let cfg = current().config.clone();
    let target = cfg["targetLanguage"].as_str().unwrap_or("zh");
    let mut payload = match kind {
        "mt" => translation(&data, target)?,
        "asr" => {
            if !matches!(
                data["response_format"].as_str(),
                None | Some("json" | "text")
            ) {
                return Err(INVALID);
            }
            json!({"audio":data["audio"],"source":data.get("language").map(|v|text(v,32)).transpose()?.unwrap_or("auto"),"batch":true})
        }
        _ => {
            let format = data["response_format"].as_str().unwrap_or("mp3");
            if !matches!(format, "pcm" | "mp3" | "wav") {
                return Err(INVALID);
            }
            let mut controls = data["controls"].as_object().cloned().unwrap_or_default();
            if let Some(speed) = data.get("speed") {
                controls.insert("speed".to_owned(), speed.clone());
            }
            let mut input = json!({"text":text(&data["input"],64000)?,"target":data["language"].as_str().unwrap_or(target),
                   "voice":data.get("voice").map(|v|text(v,256)).transpose()?.unwrap_or(""),"controls":controls,"output":{"format":format}});
            if let Some(voice) = data.get("voice_ref") {
                input["voiceRef"] = voice.clone();
            }
            input
        }
    };
    super::inference::check_enabled(&app, kind, &model).map_err(|_| FAILED)?;
    let mut entry = Request::begin(&app, kind, &model).ok_or(BUSY)?;
    payload["kind"] = json!(kind);
    payload["model"] = json!(model);
    payload["id"] = json!(entry.id);
    let mut result = super::dispatch(&app, &payload, false).await;
    if kind == "mt"
        && result.as_ref().map_or(true, |r| {
            r["text"].as_str().is_none_or(|v| v.trim().is_empty())
        })
    {
        if let Some(backup) = cfg["mtFallbackModel"]
            .as_str()
            .filter(|s| !s.is_empty() && *s != model)
        {
            if current().snapshot["availableModels"]["mt"]
                .as_array()
                .is_some_and(|a| a.iter().any(|m| m["binding"] == backup))
            {
                entry.status = "failed";
                drop(entry);
                super::inference::check_enabled(&app, "mt", backup).map_err(|_| FAILED)?;
                entry = Request::begin(&app, "mt", backup).ok_or(BUSY)?;
                payload["model"] = json!(backup);
                payload["id"] = json!(entry.id);
                result = super::dispatch(&app, &payload, false).await;
            }
        }
    }
    let response = match result {
        Ok(value) => encode(&app, kind, &data, &value, &entry.id).await,
        Err(_) => Err(FAILED),
    };
    entry.status = if response.is_ok() {
        "completed"
    } else {
        "failed"
    };
    response
}
