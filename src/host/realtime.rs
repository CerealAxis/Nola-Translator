mod input;
pub(crate) mod relay;
mod socket;

use crate::{engine, meeting, stores, Desktop, Reply};
use reqwest::Method;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicU64, Ordering},
        LazyLock,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager};
use tokio::{
    sync::{oneshot, Mutex, RwLock, RwLockReadGuard, RwLockWriteGuard},
    time::timeout,
};
use uuid::Uuid;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
const INVALID: &str = "invalidConfiguration";
const STALE: &str = "sessionNotRunning";

// Match the engine's single capture slot, including preparation and archive finalization.
static CAPTURE: RwLock<()> = RwLock::const_new(());
pub(crate) fn reserve_maintenance() -> Option<RwLockReadGuard<'static, ()>> {
    CAPTURE.try_read().ok()
}
pub(crate) fn reserve_capture() -> Option<RwLockWriteGuard<'static, ()>> {
    CAPTURE.try_write().ok()
}

struct Session {
    _capture: RwLockWriteGuard<'static, ()>,
    id: String,
    browser: bool,
    meeting: Option<String>,
    archive_failed: bool,
    pipeline: Value,
    translation_binding: Option<String>,
    relay: Option<relay::Relay>,
    active: bool,
    snapshot: Value,
    sockets: HashMap<String, socket::Socket>,
    input: Option<input::Channel>,
}
static SESSIONS: LazyLock<Mutex<HashMap<String, Session>>> = LazyLock::new(Default::default);
static PENDING: LazyLock<std::sync::Mutex<HashMap<String, oneshot::Sender<Reply>>>> =
    LazyLock::new(Default::default);
static CANCELLED_OVERLAY_STARTS: LazyLock<std::sync::Mutex<HashMap<String, Instant>>> =
    LazyLock::new(Default::default);
static REVISION: AtomicU64 = AtomicU64::new(1);

struct Pending(String);
impl Drop for Pending {
    fn drop(&mut self) {
        if let Ok(mut calls) = PENDING.lock() {
            calls.remove(&self.0);
        }
    }
}

pub(crate) async fn snapshot() -> Value {
    let sessions = SESSIONS.lock().await;
    let Some(session) = sessions.values().find(|s| s.active && !s.browser) else {
        return Value::Null;
    };
    let mut value = session.snapshot.clone();
    if let Some(start) = value["startedAtMs"].as_i64() {
        let at = value["pausedAt"]
            .as_i64()
            .unwrap_or_else(|| chrono::Utc::now().timestamp_millis());
        value["elapsedMs"] = json!((at - start - value["pausedMs"].as_i64().unwrap_or(0)).max(0));
        if let Some(object) = value.as_object_mut() {
            object.remove("pausedMs");
            object.remove("pausedAt");
        }
    }
    value
}
fn publish(app: &AppHandle, data: &Value) -> Result<(), String> {
    app.emit("engine:event", json!([data])).map_err(err)
}

pub(crate) fn warn_archive(app: &AppHandle, reported: &mut bool) {
    if !*reported {
        *reported = true;
        let _ = app.emit_to(
            "main",
            "engine:event",
            json!([{"type":"transcriptSaveFailed"}]),
        );
    }
}
async fn request(app: &AppHandle, lease: &str, channel: &str, args: &[Value]) -> Reply {
    let overlay_start = channel == "overlay:start-session";
    let id = if overlay_start {
        lease.to_owned()
    } else {
        Uuid::new_v4().to_string()
    };
    let (tx, rx) = oneshot::channel();
    {
        let mut pending = PENDING.lock().map_err(err)?;
        if pending.contains_key(&id) {
            return Err("sessionAlreadyRunning".into());
        }
        pending.insert(id.clone(), tx);
    }
    let call = Pending(id);
    app.emit_to(
        "main",
        "realtime:request",
        json!([call.0, lease, channel, args]),
    )
    .map_err(err)?;
    match timeout(Duration::from_secs(120), rx).await {
        Ok(result) => result.map_err(err)?,
        Err(error) => {
            if overlay_start {
                cancel_overlay_start(app, lease)?;
            }
            Err(err(error))
        }
    }
}
pub(crate) async fn start_from_overlay(app: &AppHandle, config: &Value, id: &Value) -> Reply {
    if !config.is_object() {
        return Err(INVALID.into());
    }
    let lease = id.as_str().filter(|id| crate::valid_id(id)).ok_or(INVALID)?;
    if overlay_start_cancelled(lease)? {
        return Err("sessionStartCancelled".into());
    }
    request(
        app,
        lease,
        "overlay:start-session",
        std::slice::from_ref(config),
    )
    .await
}

pub(crate) fn cancel_overlay_start(app: &AppHandle, lease: &str) -> Result<(), String> {
    if Uuid::parse_str(lease).is_err() {
        return Err(INVALID.into());
    }
    {
        let mut cancelled = CANCELLED_OVERLAY_STARTS.lock().map_err(err)?;
        // The cancel IPC can arrive before the start IPC.
        cancelled.retain(|_, at| at.elapsed() < Duration::from_secs(120));
        cancelled.insert(lease.to_owned(), Instant::now());
    }
    app.emit_to("main", "realtime:cancel-start", lease).map_err(err)
}

fn overlay_start_cancelled(id: &str) -> Result<bool, String> {
    Ok(CANCELLED_OVERLAY_STARTS.lock().map_err(err)?
        .get(id)
        .is_some_and(|at| at.elapsed() < Duration::from_secs(120)))
}

pub async fn control(app: &AppHandle, channel: &str, args: &[Value]) -> Reply {
    let id = args.first().and_then(Value::as_str).ok_or(STALE)?;
    let lease = SESSIONS
        .lock()
        .await
        .iter()
        .find(|(_, s)| s.active && s.id == id && !s.browser)
        .map(|(k, _)| k.clone())
        .ok_or(STALE)?;
    request(app, &lease, channel, args).await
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
async fn activate(app: &AppHandle, lease: &str, captions_enabled: bool) -> Reply {
    let mut sessions = SESSIONS.lock().await;
    if overlay_start_cancelled(lease)? {
        return Err("sessionStartCancelled".into());
    }
    let session = sessions.get_mut(lease).ok_or(STALE)?;
    if session.active {
        return Err("sessionAlreadyRunning".into());
    }
    session.active = true;
    if !session.browser {
        session.snapshot = json!({"sessionId":session.id,"meetingId":session.meeting,"status":"running","captionsEnabled":captions_enabled,"startedAtMs":chrono::Utc::now().timestamp_millis(),"segments":[],"elapsedMs":0});
        publish(
            app,
            &json!({"protocolVersion":1,"type":"sessionStarted","requestId":"backend-started","sessionId":session.id,"meetingId":session.meeting,"captionsEnabled":captions_enabled}),
        )?;
    }
    Ok(json!({"sessionId":session.id,"meetingId":session.meeting}))
}

fn merge_caption(snapshot: &mut Value, event: &Value) -> Result<bool, String> {
    if event["sessionId"] != snapshot["sessionId"] {
        return Err(STALE.into());
    }
    let segment = &event["segment"];
    let id = segment["segmentId"]
        .as_str()
        .filter(|id| !id.is_empty())
        .ok_or(INVALID)?;
    let revision = segment["revision"].as_u64().ok_or(INVALID)?;
    let rows = snapshot["segments"].as_array_mut().ok_or(STALE)?;
    if let Some(row) = rows.iter_mut().find(|v| v["segmentId"] == id) {
        if revision <= row["revision"].as_u64().ok_or(INVALID)? {
            return Ok(false);
        }
        *row = segment.clone();
    } else {
        rows.push(segment.clone())
    }
    rows.sort_by(|a, b| {
        let start = |row: &Value| row["startedAtMs"].as_f64().unwrap_or_default();
        start(a).total_cmp(&start(b))
    });
    if rows.len() > 2048 {
        rows.drain(..rows.len() - 2048);
    }
    Ok(true)
}

async fn event(app: &AppHandle, lease: &str, event: &Value) -> Reply {
    let mut sessions = SESSIONS.lock().await;
    let session = sessions
        .get_mut(lease)
        .filter(|s| s.active && !s.browser)
        .ok_or(STALE)?;
    if event["type"] != "caption" && event.get("sessionId").is_some_and(|id| *id != session.id) {
        return Err(STALE.into());
    }
    let data = &mut session.snapshot;
    let now = chrono::Utc::now().timestamp_millis();
    match event["type"].as_str().ok_or(INVALID)? {
        "caption" => {
            if !merge_caption(data, event)? {
                return Ok(Value::Null);
            }
            let segment = &event["segment"];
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
    let capture = match reserve_capture() {
        Some(capture) => capture,
        None if meeting::active() => return Err("FEATURE_CONFLICT:meeting".into()),
        None => return Err("sessionAlreadyRunning".into()),
    };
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
        Some(relay::open(app.clone(), lease.to_owned(), &[cfg]).await?)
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
        .filter(|r| r["status"] == 201)
        .and_then(|r| r["data"]["session_id"].as_str())
        .filter(|s| Uuid::parse_str(s).is_ok());
    if let Some(id) = created {
        SESSIONS.lock().await.insert(
            lease.into(),
            Session {
                _capture: capture,
                id: id.into(),
                meeting,
                archive_failed: false,
                pipeline,
                translation_binding: config["translationBinding"].as_str().map(str::to_owned),
                relay,
                browser,
                active: false,
                snapshot: Value::Null,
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
    let started = Instant::now();
    if path == "/sessions" {
        let result = create(app, lease, body.clone(), config).await;
        crate::system::log(app, "realtime.start.create", json!({
            "requestId":lease, "sessionId":result.as_ref().ok().and_then(|r| r["data"]["session_id"].as_str()),
            "elapsedMs":started.elapsed().as_millis()
        }));
        return result;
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
    let result = http_response(req).await;
    if body["type"] == "start" {
        crate::system::log(app, "realtime.start.pipeline", json!({
            "requestId":lease, "elapsedMs":started.elapsed().as_millis(),
            "state":result.as_ref().ok().and_then(|r| r["data"]["result_state"].as_str())
        }));
    }
    result
}

pub async fn handle(app: &AppHandle, channel: &str, args: &[Value]) -> Reply {
    let get = |i: usize| args.get(i).unwrap_or(&Value::Null);
    if channel == "realtime:instance" {
        let started = Instant::now();
        let instance = engine::backend_instance(app).await;
        if let Some(lease) = get(0).as_str().filter(|id| crate::valid_id(id)) {
            crate::system::log(app, "realtime.start.backend", json!({
                "requestId":lease, "elapsedMs":started.elapsed().as_millis(), "ready":instance.is_ok()
            }));
        }
        return Ok(json!({"instanceId":instance?,"pid":std::process::id()}));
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
        "realtime:overlay-start-pending" => Ok(json!(
            PENDING.lock().map_err(err)?.contains_key(id) && !overlay_start_cancelled(id)?
        )),
        "realtime:http" => http(app, id, get(1).as_str().ok_or(INVALID)?, get(2), get(3)).await,
        "realtime:input" => input::handle(app, id, get(1), get(2)).await,
        "realtime:activate" => activate(app, id, args.get(1).and_then(Value::as_bool) != Some(false)).await,
        "realtime:close" => close(app, id, *get(1) == true).await,
        "realtime:event" => event(app, id, get(1)).await,
        "realtime:socket-open" | "realtime:socket-send" | "realtime:socket-close" => {
            socket::handle(app, channel, id, get(1), get(2)).await
        }
        "realtime:reply" => {
            let tx = PENDING.lock().map_err(err)?.remove(id);
            let cancelled = overlay_start_cancelled(id)?;
            let result = if cancelled {
                Err("sessionStartCancelled".into())
            } else if let Some(error) = get(2).as_str() {
                Err(error.into())
            } else {
                Ok(get(1).clone())
            };
            let delivered = tx.is_some_and(|tx| tx.send(result).is_ok());
            Ok(json!(delivered && !cancelled))
        }
        _ => Err(INVALID.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn capture_excludes_maintenance_until_drop() {
        let first = reserve_maintenance().unwrap();
        let second = reserve_maintenance().unwrap();
        assert!(reserve_capture().is_none());
        drop(first);
        assert!(reserve_capture().is_none());
        drop(second);
        let capture = reserve_capture().unwrap();
        assert!(reserve_capture().is_none());
        assert!(reserve_maintenance().is_none());
        drop(capture);
        assert!(reserve_maintenance().is_some());
        assert!(reserve_capture().is_some());
    }

    #[test]
    fn captions_accept_only_newer_revisions_for_the_active_session() {
        let mut snapshot = json!({"sessionId":"current","segments":[]});
        let caption = |session, segment, revision, start| {
            json!({
                "sessionId":session,
                "segment":{"segmentId":segment,"revision":revision,"startedAtMs":start}
            })
        };
        let mut merge = |session, segment, revision, start| {
            merge_caption(&mut snapshot, &caption(session, segment, revision, start))
        };
        assert_eq!(merge("old", "a", 1, 0.5), Err(STALE.into()));
        assert_eq!(merge("current", "", 1, 1.0), Err(INVALID.into()));
        assert_eq!(merge("current", "a", 2, 0.9), Ok(true));
        assert_eq!(merge("current", "a", 2, 0.1), Ok(false));
        assert_eq!(merge("current", "a", 1, 0.1), Ok(false));
        assert_eq!(merge("current", "a", 3, 0.8), Ok(true));
        assert_eq!(merge("current", "b", 1, 0.7), Ok(true));
        assert_eq!(snapshot["segments"].as_array().unwrap().len(), 2);
        assert_eq!(snapshot["segments"][0]["segmentId"], "b");
        assert_eq!(snapshot["segments"][1]["revision"], 3);
    }

    #[test]
    fn overlay_can_request_start_but_cannot_drive_private_transport() {
        use crate::windows::allowed;
        assert!(allowed("overlay", "overlay:start-session"));
        assert!(!allowed("overlay-menu", "overlay:start-session"));
        for channel in [
            "engine:start-session",
            "realtime:http",
            "realtime:reply",
            "model-gateway:speech-provider",
        ] {
            assert!(!allowed("overlay", channel));
        }
    }
}
