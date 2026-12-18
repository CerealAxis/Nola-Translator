//! Public API lifecycle and model inventory. Python owns inference and live performance counters.
mod http;
mod realtime;
pub(crate) use realtime::open as open_asr;

use crate::{
    auth,
    engine::{backend, response},
    services, settings, Reply,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use reqwest::Method;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{LazyLock, Mutex, MutexGuard},
    time::Duration,
};
use tauri::{AppHandle, Emitter};
use tokio::{sync::watch, task::JoinHandle};
use uuid::Uuid;

static SPEECH: LazyLock<Mutex<HashMap<String, tokio::sync::oneshot::Sender<Value>>>> =
    LazyLock::new(Default::default);
struct SpeechCall(String);
impl Drop for SpeechCall {
    fn drop(&mut self) {
        if let Ok(mut calls) = SPEECH.lock() {
            calls.remove(&self.0);
        }
    }
}
async fn speech(app: &AppHandle, input: &Value, inspect: bool) -> Reply {
    let key = SpeechCall(Uuid::new_v4().to_string());
    let (tx, rx) = tokio::sync::oneshot::channel();
    SPEECH
        .lock()
        .map_err(|_| "ttsUnavailable")?
        .insert(key.0.clone(), tx);
    app.emit_to(
        "main",
        "model-gateway:speech",
        json!({"id":key.0,"input":input,"inspect":inspect}),
    )
    .map_err(|e| e.to_string())?;
    let result = tokio::time::timeout(Duration::from_secs(300), rx)
        .await
        .map_err(|_| "requestTimeout")?
        .map_err(|_| "ttsUnavailable")?;
    if result.is_null() {
        return Err("ttsUnavailable".into());
    }
    Ok(result)
}

const KINDS: [&str; 5] = ["asr", "mt", "tts", "llm", "ocr"];
static CURRENT: LazyLock<Mutex<Gateway>> = LazyLock::new(Default::default);
static LIFECYCLE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}
fn current() -> MutexGuard<'static, Gateway> {
    CURRENT.lock().unwrap_or_else(|e| e.into_inner())
}
fn secret() -> String {
    let bytes = [Uuid::new_v4().into_bytes(), Uuid::new_v4().into_bytes()].concat();
    URL_SAFE_NO_PAD.encode(bytes)
}

#[derive(Default)]
struct Gateway {
    snapshot: Value,
    initialized: bool,
    config: Value,
    catalog: Value,
    key: String,
    listener: Option<JoinHandle<()>>,
    shutdown: Option<watch::Sender<()>>,
    tickets: HashMap<String, i64>,
    lease: Option<String>,
}

fn base() -> Value {
    let mut services = json!({});
    for k in KINDS {
        services[k] = json!({"state":"stopped","name":"","model":""})
    }
    json!({"state":"stopped","address":"http://127.0.0.1:17860/v2","port":17860,
           "connections":0,"activeRequests":0,"services":services,"requests":[],"availableModels":{}})
}

impl Gateway {
    fn emit(&self, app: &AppHandle) {
        let _ = app.emit("model-gateway:changed", [&self.snapshot]);
    }
    fn key(&mut self, app: &AppHandle, rotate: bool) -> Result<String, String> {
        if self.key.is_empty() {
            self.key = auth::get(app, "model-gateway")?;
        }
        if rotate || self.key.is_empty() {
            let value = format!("nola-{}", secret());
            auth::access(app, "model-gateway", Some(&value))?;
            self.key = value;
            self.cancel();
        }
        Ok(self.key.clone())
    }
    fn cancel(&mut self) {
        self.tickets.clear();
        if let Some(tx) = &self.shutdown {
            tx.send_replace(());
        }
    }
    fn refresh(&mut self) {
        if self.snapshot.is_null() {
            self.snapshot = base();
        }
        for k in KINDS {
            let service = &self.snapshot["services"][k];
            let available: Vec<_> = self.catalog[k]["models"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|m| {
                    if m["binding"] == "cloud:recognition"
                        && self.snapshot["services"]["asr"]["nativeTranslation"] != true
                    {
                        return false;
                    }
                    m["origin"] == "cloud"
                        || self.config["loadMode"] != "direct"
                        || (service["model"] == m["binding"] && service["state"] == "ready")
                })
                .cloned()
                .collect();
            self.snapshot["availableModels"][k] = json!(available);
        }
    }
    fn binding(&self, kind: &str) -> Option<String> {
        if self.snapshot["state"] != "running"
            || self.config["externalEnabled"] == false
            || self.config["externalCapabilities"][kind] == false
        {
            return None;
        }
        let legacy = self.catalog[kind]["legacy"].as_str().unwrap_or("");
        let binding = if legacy.is_empty() {
            if self.config[kind] != true {
                return None;
            }
            self.snapshot["services"][kind]["model"].as_str()?
        } else {
            legacy
        };
        self.snapshot["availableModels"][kind]
            .as_array()?
            .iter()
            .any(|v| v["binding"] == binding && binding != "cloud:recognition")
            .then(|| binding.into())
    }
}

struct Request {
    app: AppHandle,
    id: String,
    status: &'static str,
}
impl Request {
    fn begin(app: &AppHandle, kind: &str, model: &str) -> Option<Self> {
        let mut g = current();
        let concurrency = g.catalog[kind]["concurrency"].as_u64().unwrap_or(1) as usize;
        let requests = g.snapshot["requests"].as_array_mut()?;
        if requests
            .iter()
            .filter(|r| r["status"] == "running" && r["kind"] == kind && r["model"] == model)
            .count()
            >= concurrency
        {
            return None;
        }
        let id = Uuid::new_v4().to_string();
        requests.insert(
            0,
            json!({"id":id,"kind":kind,"model":model,"status":"running","startedAt":now()}),
        );
        while requests.len() > 64 {
            if let Some(i) = requests.iter().rposition(|r| r["status"] != "running") {
                requests.remove(i);
            } else {
                break;
            }
        }
        g.snapshot["activeRequests"] =
            json!(requests.iter().filter(|r| r["status"] == "running").count());
        g.emit(app);
        Some(Self {
            app: app.clone(),
            id,
            status: "cancelled",
        })
    }
}
impl Drop for Request {
    fn drop(&mut self) {
        let mut g = current();
        let Some(requests) = g.snapshot["requests"].as_array_mut() else {
            return;
        };
        if let Some(r) = requests.iter_mut().find(|r| r["id"] == self.id) {
            r["status"] = json!(self.status);
            r["durationMs"] = json!(now() - r["startedAt"].as_i64().unwrap_or_default());
            if self.status == "failed" {
                r["error"] = json!("Inference failed")
            }
            g.snapshot["activeRequests"] =
                json!(requests.iter().filter(|r| r["status"] == "running").count());
            g.emit(&self.app);
        }
    }
}

async fn read(app: &AppHandle, path: &str) -> Reply {
    response(
        backend(app, Method::GET, path)
            .await?
            .timeout(Duration::from_secs(4)),
    )
    .await
}

async fn snapshot(app: &AppHandle) -> Reply {
    if current().snapshot["state"] == "running" {
        let (models, instances) = tokio::join!(
            read(app, "gateway/capabilities"),
            read(app, "gateway/instances")
        );
        if let (Ok(c), Ok(i)) = (models, instances) {
            let mut g = current();
            if g.snapshot["state"] == "running" {
                g.snapshot["realtime"] = json!({"models":c["models"],"instances":i["instances"]});
                if g.config["loadMode"] != "direct" {
                    for kind in ["asr", "mt", "tts"] {
                        let service = &mut g.snapshot["services"][kind];
                        if let Some(id) = service["model"]
                            .as_str()
                            .and_then(|s| s.strip_prefix("resource:"))
                        {
                            if !matches!(
                                service["state"].as_str(),
                                Some("pending" | "ready" | "loading")
                            ) {
                                continue;
                            }
                            let found = i["instances"]
                                .as_array()
                                .into_iter()
                                .flatten()
                                .find(|v| v["model_id"] == id);
                            service["state"] =
                                json!(match found.and_then(|v| v["state"].as_str()) {
                                    Some("ready" | "busy") => "ready",
                                    Some("loading") => "loading",
                                    _ => "pending",
                                });
                        }
                    }
                }
            }
        }
    }
    let mut g = current();
    g.refresh();
    Ok(g.snapshot.clone())
}

async fn policy(app: &AppHandle, mode: &str, models: &[String]) -> Reply {
    response(
        backend(app, Method::PUT, "gateway/loading-policy")
            .await?
            .json(&json!({"mode":mode,"models":models})),
    )
    .await
}

async fn load(app: &AppHandle, kind: &str, model: &str) -> Reply {
    if kind == "llm" {
        let id = Uuid::new_v4().to_string();
        let result = response(
            backend(app, Method::POST, "gateway/language-models")
                .await?
                .json(&json!({"model":model,"lease_id":id,"max_concurrency":1})),
        )
        .await?;
        current().lease = Some(id);
        return Ok(result);
    }
    if kind == "ocr" {
        return response(
            backend(app, Method::POST, "screen/ocr/load")
                .await?
                .query(&[("resource_id", model)]),
        )
        .await;
    }
    response(
        backend(app, Method::POST, "gateway/load")
            .await?
            .json(&json!({"model":model,"kind":kind})),
    )
    .await
}

async fn launch(app: &AppHandle, saved: &Value) -> Result<(), String> {
    let cfg = &saved["modelGateway"];
    let mode = cfg["loadMode"].as_str().unwrap_or("on-demand");
    let host = if cfg["host"] == "0.0.0.0" {
        "0.0.0.0"
    } else {
        "127.0.0.1"
    };
    let port = cfg["port"]
        .as_u64()
        .filter(|p| (1024..=65535).contains(p))
        .unwrap_or(17860) as u16;
    let catalog = {
        let mut g = current();
        g.config = cfg.clone();
        g.snapshot = base();
        g.snapshot["address"] = json!(format!("http://{host}:{port}/v2"));
        g.snapshot["port"] = json!(port);
        g.snapshot["state"] = json!("starting");
        g.snapshot["loadMode"] = json!(mode);
        g.refresh();
        g.emit(app);
        if cfg["externalEnabled"] != false {
            g.key(app, false)?;
        }
        g.shutdown = Some(watch::channel(()).0);
        g.catalog.clone()
    };
    if cfg["externalEnabled"] != false {
        let socket = tokio::net::TcpListener::bind((host, port))
            .await
            .map_err(|e| {
                if e.kind() == std::io::ErrorKind::AddrInUse {
                    "EADDRINUSE".to_string()
                } else {
                    e.to_string()
                }
            })?;
        let router = http::router(app.clone());
        current().listener = Some(tokio::spawn(async move {
            if let Err(e) = axum::serve(socket, router).await {
                eprintln!("Gateway listener: {e}");
            }
        }));
    }
    let mut selected = Vec::new();
    for kind in KINDS {
        if cfg[kind] != true {
            continue;
        }
        let key = format!("{kind}Model");
        let model = [
            &cfg[&key],
            &saved["modelPolicy"]["defaults"][kind],
            &catalog[kind]["binding"],
        ]
        .into_iter()
        .filter_map(Value::as_str)
        .find(|s| !s.is_empty())
        .unwrap_or_default();
        if mode != "direct" && model.is_empty() {
            continue;
        }
        let model = if model.is_empty() || model.contains(':') {
            model.to_owned()
        } else {
            format!("resource:{model}")
        };
        let found = catalog[kind]["models"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|m| m["binding"] == model);
        let mut service = json!({"name":found.map(|m|m["name"].clone()).unwrap_or_else(||json!(model)),"model":model,"state":"ready"});
        if model.is_empty() || saved["modelPolicy"]["enabled"][format!("{kind}:{model}")] == false {
            service["state"] = json!("failed");
            service["error"] = json!("modelNotReady");
        } else if let Some(id) = model.strip_prefix("resource:") {
            service["state"] = json!(if mode == "direct" {
                "loading"
            } else {
                "pending"
            });
            if mode == "direct" {
                selected.push((kind, id.to_string(), false));
            }
        } else if model == "cloud:aliyun" && kind == "asr" {
            service["nativeTranslation"] = json!(true);
        }
        current().snapshot["services"][kind] = service;
    }
    if mode == "direct" && cfg["mt"] == true {
        if let Some(backup) = cfg["mtFallbackModel"]
            .as_str()
            .and_then(|b| b.strip_prefix("resource:"))
        {
            selected.push(("mt", backup.to_owned(), true));
        }
    }
    // On-demand instances keep the engine's own idle timer, independent of the API listener.
    if mode == "direct" && !selected.is_empty() {
        let models: Vec<_> = selected
            .iter()
            .filter(|(kind, _, _)| matches!(*kind, "mt" | "tts" | "asr"))
            .map(|(_, id, _)| id.clone())
            .collect();
        policy(app, mode, &models).await?;
        for (kind, id, backup) in selected {
            current().emit(app);
            let result = load(app, kind, &id).await;
            let mut g = current();
            let service = &mut g.snapshot["services"][kind];
            if backup {
                service["fallbackReady"] = json!(result.is_ok());
            } else if let Err(message) = result {
                service["state"] = json!("failed");
                service["error"] = json!(message);
            } else {
                service["state"] = json!("ready");
            }
        }
    }
    let mut g = current();
    g.snapshot["state"] = json!("running");
    g.refresh();
    g.emit(app);
    Ok(())
}

async fn shutdown(app: &AppHandle, error: Option<String>) {
    let (listener, lease, configured, ocr) = {
        let mut g = current();
        if g.snapshot.is_null() {
            g.snapshot = base();
        }
        g.snapshot["state"] = json!("stopping");
        g.cancel();
        g.shutdown = None;
        g.emit(app);
        let configured = g.config["loadMode"] == "direct"
            && KINDS.iter().any(|&k| {
                g.snapshot["services"][k]["model"]
                    .as_str()
                    .is_some_and(|s| s.starts_with("resource:"))
            });
        let ocr = &g.snapshot["services"]["ocr"];
        let id = ocr["model"]
            .as_str()
            .filter(|_| ocr["state"] == "ready")
            .and_then(|s| s.strip_prefix("resource:"))
            .map(str::to_owned);
        (g.listener.take(), g.lease.take(), configured, id)
    };
    if let Some(listener) = listener {
        listener.abort();
        let _ = listener.await;
    }
    if let Some(id) = lease {
        if let Ok(req) = backend(
            app,
            Method::DELETE,
            &format!("gateway/language-models/{id}"),
        )
        .await
        {
            let _ = response(req).await;
        }
    }
    if let Some(id) = ocr {
        if let Ok(req) = backend(app, Method::POST, "screen/ocr/release").await {
            let _ = response(req.query(&[("resource_id", id)])).await;
        }
    }
    if configured {
        let _ = policy(app, "on-demand", &[]).await;
    }
    let mut g = current();
    g.snapshot["state"] = json!(if error.is_some() { "failed" } else { "stopped" });
    if let Some(reason) = error {
        g.snapshot["error"] = json!(reason);
        g.snapshot["errorCode"] = json!(reason);
    }
    for kind in KINDS {
        g.snapshot["services"][kind]["state"] = json!("stopped");
    }
    g.refresh();
    g.emit(app);
}

async fn start(app: &AppHandle, saved: &Value) {
    if let Err(reason) = launch(app, saved).await {
        shutdown(app, Some(reason)).await;
    }
}

// A running API listener is not permission to preload when switching to direct mode.
fn should_run(saved: &Value, running_direct: bool) -> bool {
    let cfg = &saved["modelGateway"];
    if cfg["loadMode"] == "direct" {
        return running_direct;
    }
    saved["onboardingStatus"] != "pending" && cfg["externalEnabled"] == true
}

pub async fn configure(app: &AppHandle) {
    let _guard = LIFECYCLE.lock().await;
    let saved = settings(app);
    let (running, needed) = {
        let g = current();
        if !g.initialized {
            return;
        }
        let running = g.snapshot["state"] == "running";
        let needed = should_run(&saved, running && g.snapshot["loadMode"] == "direct");
        if needed
            && g.config == saved["modelGateway"]
            && (running || g.snapshot["state"] == "failed")
        {
            return;
        }
        (running, needed)
    };
    if running {
        shutdown(app, None).await;
    }
    if needed {
        start(app, &saved).await;
    }
}

pub async fn handle(app: &AppHandle, ch: &str, args: &[Value]) -> Reply {
    if matches!(
        ch,
        "model-gateway:status" | "model-gateway:start" | "model-gateway:sync"
    ) {
        if let Some(catalog) = args.first().filter(|v| v.is_object()) {
            let mut g = current();
            g.catalog = catalog.clone();
            if g.snapshot["state"] != "running" {
                g.config = settings(app)["modelGateway"].take();
            }
            g.refresh();
        }
    }
    match ch {
        "model-gateway:speech-result" => {
            let id = args
                .first()
                .and_then(Value::as_str)
                .ok_or("INVALID_ARGUMENT")?;
            if let Some(tx) = SPEECH.lock().map_err(|_| "ttsUnavailable")?.remove(id) {
                let _ = tx.send(args.get(1).cloned().unwrap_or_default());
            }
            Ok(Value::Null)
        }
        "model-gateway:sync" => {
            current().initialized = true;
            configure(app).await;
            Ok(Value::Null)
        }
        "model-gateway:status" => snapshot(app).await,
        "model-gateway:performance-snapshot" => read(app, "gateway/performance").await,
        "model-gateway:reveal-key" | "model-gateway:rotate-key" => current()
            .key(app, ch == "model-gateway:rotate-key")
            .map(Value::String),
        "model-gateway:start" | "model-gateway:stop" => {
            let _guard = LIFECYCLE.lock().await;
            if ch == "model-gateway:start" {
                let saved = settings(app);
                if saved["modelGateway"]["loadMode"] == "direct"
                    && current().snapshot["state"] != "running"
                {
                    start(app, &saved).await;
                }
            } else {
                shutdown(app, None).await;
            }
            snapshot(app).await
        }
        _ => Err("invalidConfiguration".into()),
    }
}
