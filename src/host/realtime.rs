mod input;
pub(crate) mod relay;
mod socket;

use crate::{
    engine::{self, Workers},
    meeting, stores, Desktop, Reply,
};
use reqwest::Method;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicU64, Ordering},
        LazyLock,
    },
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};
use tokio::{
    sync::{oneshot, Mutex},
    time::timeout,
};
use uuid::Uuid;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
const INVALID: &str = "invalidConfiguration";
const STALE: &str = "sessionNotRunning";
struct Session {
    id: String,
    browser: bool,
    meeting: Option<String>,
    archive_failed: bool,
    pipeline: Value,
    translation_binding: Option<String>,
    relay: Option<relay::Relay>,
    active: bool,
    sockets: HashMap<String, socket::Socket>,
    input: Option<input::Channel>,
}
static SESSIONS: LazyLock<Mutex<HashMap<String, Session>>> = LazyLock::new(Default::default);
static PENDING: LazyLock<Mutex<HashMap<String, oneshot::Sender<Reply>>>> =
    LazyLock::new(Default::default);
static REVISION: AtomicU64 = AtomicU64::new(1);

pub(crate) async fn active() -> bool {
    SESSIONS.lock().await.values().any(|s| !s.browser)
}
fn publish(app: &AppHandle, data: &Value) -> Result<(), String> {
    app.emit("engine:event", json!([data])).map_err(err)
}

pub(crate) fn warn_archive(app: &AppHandle, reported: &mut bool) {
    if !*reported {
        *reported = true;
        let _ = app.emit_to("main", "engine:event", json!([{"type":"transcriptSaveFailed"}]));
    }
}
async fn request(app: &AppHandle, lease: &str, channel: &str, args: &[Value]) -> Reply {
    let id = Uuid::new_v4().to_string();
    let (tx, rx) = oneshot::channel();
    PENDING.lock().await.insert(id.clone(), tx);
    let reply = match app.emit_to(
        "main",
        "realtime:request",
        json!([id, lease, channel, args]),
    ) {
        Ok(_) => timeout(Duration::from_secs(120), rx)
            .await
            .map_err(err)
            .and_then(|r| r.map_err(err))
            .and_then(|r| r),
        Err(error) => Err(err(error)),
    };
    PENDING.lock().await.remove(&id);
    reply
}
pub async fn control(app: &AppHandle, channel: &str, args: &[Value]) -> Option<Reply> {
    let id = args.first()?.as_str()?;
    let lease = SESSIONS
        .lock()
        .await
        .iter()
        .find(|(_, s)| s.id == id && !s.browser)
        .map(|(k, _)| k.clone())?;
    Some(request(app, &lease, channel, args).await)
}
pub async fn stop(app: &AppHandle) {
    let leases = SESSIONS.lock().await.keys().cloned().collect::<Vec<_>>();
    for lease in leases {
        let _ = timeout(Duration::from_secs(4), close(app, &lease, true)).await;
    }
}

async fn close(app: &AppHandle, lease: &str, force: bool) -> Reply {
    let Some(mut session) = SESSIONS.lock().await.remove(lease) else {
        return Ok(Value::Null);
    };
    let mut result = Ok(());
    if !session.browser {
        let workers = app.state::<Workers>();
        let mut data = workers.session.lock().await;
        if data["sessionId"] == session.id {
            *data = Value::Null
        }
        if let Some(id) = &session.meeting {
            let root = &app.state::<Desktop>().root;
            result = if session.active {
                if let Err(error) = stores::finish(root, id, force || session.archive_failed) {
                    eprintln!("realtime archive finish: {error}");
                    warn_archive(app, &mut session.archive_failed);
                }
                Ok(())
            } else {
                stores::abandon(root, id)
            };
        }
        if session.active {
            let _ = publish(
                app,
                &json!({"protocolVersion":1,"type":"sessionStopped","requestId":"backend-stopped","sessionId":session.id}),
            );
        }
    }
    if force {
        if let Ok(req) = engine::backend(
            app,
            Method::POST,
            &format!("sessions/{}/commands", session.id),
        )
        .await
        {
            let _ = req
                .json(&json!({"command_id":Uuid::new_v4().to_string(),"type":"stop"}))
                .timeout(Duration::from_secs(3))
                .send()
                .await;
        }
    }
    result?;
    Ok(Value::Null)
}
async fn activate(app: &AppHandle, lease: &str) -> Reply {
    let mut sessions = SESSIONS.lock().await;
    let session = sessions.get_mut(lease).ok_or(STALE)?;
    if session.active {
        return Err("sessionAlreadyRunning".into());
    }
    session.active = true;
    if !session.browser {
        let workers = app.state::<Workers>();
        *workers.session.lock().await = json!({"sessionId":session.id,"meetingId":session.meeting,"status":"running","startedAtMs":chrono::Utc::now().timestamp_millis(),"segments":[],"elapsedMs":0});
        publish(
            app,
            &json!({"protocolVersion":1,"type":"sessionStarted","requestId":"backend-started","sessionId":session.id,"meetingId":session.meeting}),
        )?;
    }
    Ok(json!({"sessionId":session.id,"meetingId":session.meeting}))
}

async fn event(app: &AppHandle, lease: &str, event: &Value) -> Reply {
    let mut sessions = SESSIONS.lock().await;
    let session = sessions
        .get_mut(lease)
        .filter(|s| s.active && !s.browser)
        .ok_or(STALE)?;
    if let Some(id) = event["sessionId"].as_str() {
        if id != session.id {
            return Err(STALE.into());
        }
    }
    let workers = app.state::<Workers>();
    let mut data = workers.session.lock().await;
    let now = chrono::Utc::now().timestamp_millis();
    match event["type"].as_str().ok_or(INVALID)? {
        "caption" => {
            let segment = &event["segment"];
            let rows = data["segments"].as_array_mut().ok_or(STALE)?;
            let previous = rows
                .iter_mut()
                .find(|v| v["segmentId"] == segment["segmentId"]);
            if let Some(row) = previous {
                if segment["revision"].as_u64() <= row["revision"].as_u64() {
                    return Ok(Value::Null);
                }
                *row = segment.clone();
            } else {
                rows.push(segment.clone())
            }
            rows.sort_by_key(|s| s["startedAtMs"].as_i64().unwrap_or_default());
            if rows.len() > 2048 {
                rows.drain(..rows.len() - 2048);
            }
            if let Some(id) = &session.meeting {
                if let Err(error) = stores::record(&app.state::<Desktop>().root, id, segment) {
                    eprintln!("realtime archive: {error}");
                    warn_archive(app, &mut session.archive_failed);
                }
            }
        }
        "status" if event["code"] == "paused" => {
            if data["pausedAt"].is_null() {
                data["pausedAt"] = json!(now)
            }
            data["status"] = json!("paused");
        }
        "status" if event["code"] == "listening" => {
            if let Some(start) = data["pausedAt"].as_i64() {
                data["pausedMs"] =
                    json!(data["pausedMs"].as_i64().unwrap_or(0) + (now - start).max(0));
                data["pausedAt"] = Value::Null;
            }
            data["status"] = json!("running");
        }
        "status" | "liveSpeech" | "liveInput" | "realtimePlayback" | "error" | "liveTiming" => {}
        _ => return Err(INVALID.into()),
    }
    publish(app, event)?;
    Ok(Value::Null)
}

async fn http_response(req: reqwest::RequestBuilder) -> Reply {
    let res = req.send().await.map_err(err)?;
    let status = res.status().as_u16();
    let data = res.json::<Value>().await.map_err(err)?;
    Ok(json!({"status":status,"data":data}))
}
async fn create(app: &AppHandle, lease: &str, mut body: Value, config: &Value) -> Reply {
    let browser = body["owner"] == "browser_captions";
    if !browser && body["owner"] != "quick_interpret" {
        return Err(INVALID.into());
    }
    if meeting::active().await {
        return Err("FEATURE_CONFLICT:meeting".into());
    }
    let mut sessions = SESSIONS.lock().await;
    if sessions.contains_key(lease)
        || sessions.values().any(|s| s.browser == browser)
        || (!browser && !app.state::<Workers>().session.lock().await.is_null())
    {
        return Err("sessionAlreadyRunning".into());
    }
    let request = engine::backend(app, Method::POST, "sessions").await?;
    let cfg = &mut body["config"];
    let fields = cfg.as_object_mut().ok_or(INVALID)?;
    fields.remove("recording_path");
    fields.remove("save_record");
    if cfg["input"]["capture_backend"] == "windows_process_exclude" {
        cfg["input"]["excluded_process_tree"] = json!([std::process::id()]);
    }
    let pipeline = cfg["pipeline"].clone();
    let relay = if pipeline["tts_model"] == "nola-provider-tts" {
        Some(relay::open(app.clone(), lease.to_owned()).await?)
    } else {
        None
    };
    let root = &app.state::<Desktop>().root;
    let meeting = if browser {
        None
    } else {
        let mut input = json!({"sourceLanguage":config["sourceLanguage"],"targetLanguages":config["targetLanguages"]});
        let id = stores::begin_realtime_session(root, &mut input)?;
        if let Some(path) = input.get("recordingPath") {
            cfg["recording_path"] = path.clone()
        }
        id
    };
    if !browser && meeting.is_none() {
        cfg["save_record"] = json!(false);
    }
    let result = http_response(request.json(&body)).await;
    let created = result
        .as_ref()
        .ok()
        .and_then(|r| r["data"]["session_id"].as_str())
        .filter(|s| Uuid::parse_str(s).is_ok());
    if let Some(id) = created {
        sessions.insert(
            lease.into(),
            Session {
                id: id.into(),
                meeting,
                archive_failed: false,
                pipeline,
                translation_binding: config["translationBinding"].as_str().map(str::to_owned),
                relay,
                browser,
                active: false,
                sockets: HashMap::new(),
                input: (browser && body["config"]["input"]["kind"] == "browser_tab")
                    .then(Default::default),
            },
        );
    } else if let Some(id) = meeting {
        stores::abandon(root, &id)?
    }
    result
}
fn headers(
    app: &AppHandle,
    session: &Session,
    request: reqwest::RequestBuilder,
) -> Result<reqwest::RequestBuilder, String> {
    let request = meeting::headers(
        app,
        request,
        &session.pipeline,
        session.translation_binding.as_deref(),
    )?;
    Ok(match &session.relay {
        Some(relay) => relay.attach(request),
        None => request,
    })
}
async fn http(app: &AppHandle, lease: &str, path: &str, body: &Value, config: &Value) -> Reply {
    if path == "/sessions" {
        return create(app, lease, body.clone(), config).await;
    }
    let route = path.strip_prefix('/').ok_or(INVALID)?;
    let method = if body.is_null() {
        Method::GET
    } else {
        Method::POST
    };
    let mut req = engine::backend(app, method, route).await?;
    let mut reset = None;
    if !matches!(route, "audio/preflight" | "gateway/capabilities") {
        let sessions = SESSIONS.lock().await;
        let session = sessions.get(lease).ok_or(STALE)?;
        let parts = route.split('/').collect::<Vec<_>>();
        match parts.as_slice() {
            ["sessions", id] | ["sessions", id, "speech"] | ["sessions", id, "input", "end"]
                if *id == session.id => {}
            ["sessions", id, "commands"] if *id == session.id => {
                if body["type"] == "start" {
                    req = headers(app, session, req)?;
                } else if matches!(
                    body["type"].as_str(),
                    Some("pause" | "resume" | "reset_stream" | "stop")
                ) {
                    reset = session.input.clone();
                }
            }
            ["sessions", id, "playback", job, "retry" | "skip"]
                if *id == session.id && crate::valid_id(job) => {}
            _ => return Err(INVALID.into()),
        }
    }
    if let Some(input) = reset {
        input::reset(&input).await;
    }
    if !body.is_null() {
        req = req.json(body)
    }
    http_response(req).await
}

pub async fn handle(app: &AppHandle, channel: &str, args: &[Value]) -> Reply {
    let get = |i: usize| args.get(i).unwrap_or(&Value::Null);
    if channel == "realtime:instance" {
        return Ok(
            json!({"instanceId":engine::backend_instance(app).await?,"pid":std::process::id()}),
        );
    }
    if channel == "realtime:glossary" {
        let libraries = get(0).as_array().ok_or(INVALID)?;
        let revision = REVISION.fetch_add(1, Ordering::Relaxed);
        return engine::response(
            engine::backend(app, Method::PUT, "realtime/glossary")
                .await?
                .json(&json!({"revision":revision,"libraries":libraries})),
        )
        .await;
    }
    let id = get(0)
        .as_str()
        .filter(|s| Uuid::parse_str(s).is_ok())
        .ok_or(INVALID)?;
    match channel {
        "realtime:http" => http(app, id, get(1).as_str().ok_or(INVALID)?, get(2), get(3)).await,
        "realtime:input" => input::handle(app, id, get(1), get(2)).await,
        "realtime:activate" => activate(app, id).await,
        "realtime:close" => close(app, id, *get(1) == true).await,
        "realtime:event" => event(app, id, get(1)).await,
        "realtime:socket-open" | "realtime:socket-send" | "realtime:socket-close" => {
            socket::handle(app, channel, id, get(1), get(2)).await
        }
        "realtime:reply" => {
            if let Some(tx) = PENDING.lock().await.remove(id) {
                let result = if let Some(error) = get(2).as_str() {
                    Err(error.into())
                } else {
                    Ok(get(1).clone())
                };
                let _ = tx.send(result);
            }
            Ok(Value::Null)
        }
        _ => Err(INVALID.into()),
    }
}
