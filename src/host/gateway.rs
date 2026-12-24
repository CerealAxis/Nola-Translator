//! Admission, model routing and desktop/external inference adapters.
//! Python owns model instances, leases and performance counters.
mod asr;
mod http;
mod inference;
mod ocr;
mod realtime;
mod speech_provider;
pub(crate) use realtime::{asr_headers, open as open_asr};
pub(crate) use speech_provider::SpeechGrant;

use crate::{
    auth,
    engine::{backend, backend_instance, existing_backend_instance, response},
    settings, Reply,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use inference::Inference;
use reqwest::Method;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    future::Future,
    sync::{LazyLock, Mutex, MutexGuard},
    time::Duration,
};
use tauri::{AppHandle, Emitter};
use tokio::{sync::watch, task::JoinHandle};
use uuid::Uuid;

pub(crate) fn s2s_headers(
    app: &AppHandle,
    mut req: reqwest::RequestBuilder,
    model: &str,
) -> Result<reqwest::RequestBuilder, String> {
    let slot = match model {
        "gpt-realtime-translate" => "live-s2s:openai".to_owned(),
        "gemini-4-live-translate" => "live-s2s:gemini".to_owned(),
        "qwen3.8-livetranslate-flash-realtime" | "qwen3.5-livetranslate-flash-realtime" => {
            let saved = settings(app);
            let rec = &saved["recognition"];
            if rec["aliyunWorkspaceId"]
                .as_str()
                .unwrap_or("")
                .trim()
                .is_empty()
            {
                return Err("CLOUD_MODEL_WORKSPACE_REQUIRED".into());
            }
            for (field, name) in [
                ("aliyunWorkspaceId", "workspace"),
                ("aliyunRegion", "region"),
                ("aliyunS2sEndpoint", "endpoint"),
            ] {
                if let Some(value) = rec[field].as_str().filter(|s| !s.is_empty()) {
                    req = req.header(format!("x-nola-provider-{name}"), value);
                }
            }
            "aliyun-asr".to_owned()
        }
        "volc.service_type.10053" | "azure-live-interpreter" => {
            let (service, preset) = if model == "azure-live-interpreter" {
                ("azure-s2s", "Live Interpreter")
            } else {
                ("doubao-s2s", model)
            };
            let saved = settings(app);
            let connection = saved["modelWorkspace"]["connections"]
                .as_array()
                .and_then(|items| {
                    items.iter().find(|item| {
                        item["capability"] == "S2S"
                            && item["service"] == service
                            && item["models"][0]["id"] == preset
                            && item["models"][0]["enabled"] == true
                    })
                })
                .ok_or("invalidConfiguration")?;
            let id = connection["id"]
                .as_str()
                .filter(|id| crate::valid_id(id))
                .ok_or("invalidConfiguration")?;
            if service == "azure-s2s" {
                let endpoint = connection["endpoint"].as_str().unwrap_or("").trim();
                if !valid_azure_speech_endpoint(endpoint) {
                    return Err("invalidConfiguration".into());
                }
                req = req.header("x-nola-provider-endpoint", endpoint);
            }
            format!("cloud-model:{id}")
        }
        _ => return Err("invalidConfiguration".into()),
    };
    let key = auth::get(app, &slot)?;
    if key.trim().is_empty() {
        return Err("CLOUD_MODEL_KEY_REQUIRED".into());
    }
    Ok(req.header("x-nola-provider-key", key))
}

fn valid_azure_speech_endpoint(endpoint: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(endpoint) else {
        return false;
    };
    let host = url.host_str().unwrap_or("");
    let resource = host
        .strip_suffix(".cognitiveservices.azure.com")
        .or_else(|| host.strip_suffix(".stt.speech.microsoft.com"));
    url.scheme() == "wss"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && url.fragment().is_none()
        && matches!(url.query(), None | Some("setfeature=llm"))
        && matches!(
            url.path(),
            "/stt/speech/universal/v2" | "/stt/speech/universal/v2/"
        )
        && resource.is_some_and(|s| {
            !s.is_empty()
                && s.len() <= 63
                && !s.starts_with('-')
                && !s.ends_with('-')
                && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
}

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
    let grant = SpeechGrant::new(input["model"].as_str().ok_or("modelNotReady")?)?;
    let key = SpeechCall(grant.id().to_owned());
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
    backend_id: Option<String>,
    direct_models: Vec<(&'static str, String, bool)>,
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
            if self.snapshot["state"] == "running"
                && service["model"].as_str().is_some_and(|id| {
                    id.starts_with("custom:")
                        || id.starts_with("mt-custom:")
                        || id.starts_with("cloud:") && id != "cloud:recognition"
                })
            {
                let service = &mut self.snapshot["services"][k];
                if let Some(model) = available.iter().find(|m| m["binding"] == service["model"]) {
                    service["state"] = json!("ready");
                    service["name"] = model["name"].clone();
                    if let Some(object) = service.as_object_mut() {
                        object.remove("error");
                    }
                } else {
                    service["state"] = json!("failed");
                    service["error"] = json!("modelNotReady");
                }
            }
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
        if g.snapshot.is_null() {
            g.snapshot = base();
        }
        let configured = &g.catalog[kind];
        let concurrency = if configured["binding"] == model || configured["legacy"] == model {
            configured["concurrency"].as_u64()
        } else {
            g.config["concurrency"][kind].as_u64()
        }
        .unwrap_or(if model.starts_with("resource:") {
            1
        } else {
            10
        })
        .max(1) as usize;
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
static CAPACITY: tokio::sync::Notify = tokio::sync::Notify::const_new();
type PendingRequests = HashMap<String, Option<tokio::sync::oneshot::Sender<()>>>;
static PENDING: LazyLock<Mutex<PendingRequests>> = LazyLock::new(Default::default);

struct PendingRequest<'a>(&'a str);
impl PendingRequest<'_> {
    async fn run<T>(
        id: Option<&str>,
        operation: impl Future<Output = Result<T, String>>,
    ) -> Result<T, String> {
        let Some(id) = id else {
            return operation.await;
        };
        let (tx, rx) = tokio::sync::oneshot::channel();
        {
            let mut pending = PENDING.lock().map_err(|_| "modelNotReady")?;
            if pending.contains_key(id) {
                return Err("Duplicate model request".into());
            }
            pending.insert(id.to_owned(), Some(tx));
        }
        let _pending = PendingRequest(id);
        tokio::select! {
            biased;
            _ = rx => Err("Cancelled".into()),
            result = operation => result,
        }
    }
}

impl Drop for PendingRequest<'_> {
    fn drop(&mut self) {
        if let Ok(mut pending) = PENDING.lock() {
            pending.remove(self.0);
        }
    }
}
struct VoiceRequest {
    request: Request,
    caller_id: Option<String>,
    _grant: SpeechGrant,
}

type VoiceRequests = HashMap<String, VoiceRequest>;
static VOICE_REQUESTS: LazyLock<Mutex<VoiceRequests>> = LazyLock::new(Default::default);

impl Request {
    async fn acquire(app: &AppHandle, kind: &str, binding: &str) -> Result<Self, String> {
        if binding.is_empty() || binding.len() > 512 || !KINDS.contains(&kind) {
            return Err("invalidConfiguration".into());
        }
        // Internal callers queue behind the same limit used by the external API.
        tokio::time::timeout(Duration::from_secs(120), async {
            loop {
                let released = CAPACITY.notified();
                if let Some(entry) = Self::begin(app, kind, binding) {
                    return entry;
                }
                released.await;
            }
        })
        .await
        .map_err(|_| "REQUEST_TIMEOUT".into())
    }

    async fn admit(app: &AppHandle, kind: &str, binding: &str) -> Result<Self, String> {
        restore_direct_backend(app).await?;
        let mut entry = Self::acquire(app, kind, binding).await?;
        if let Err(reason) = inference::check_enabled(app, kind, binding) {
            entry.status = "failed";
            return Err(reason);
        }
        Ok(entry)
    }

    fn finish(mut self, result: Reply) -> Reply {
        self.status = match &result {
            Ok(_) => "completed",
            Err(reason) if reason == "Cancelled" => "cancelled",
            Err(_) => "failed",
        };
        result
    }
}

impl Drop for Request {
    fn drop(&mut self) {
        let mut g = current();
        CAPACITY.notify_waiters();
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
    if restore_direct_backend(app).await.is_ok() && current().snapshot["state"] == "running" {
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
        let saved = settings(app);
        let context = crate::language::local_context_window(&saved, model);
        let concurrency = saved["modelGateway"]["concurrency"]["llm"]
            .as_u64()
            .unwrap_or(1)
            .max(1);
        let result = response(
            backend(app, Method::POST, "gateway/language-models")
                .await?
                .json(&json!({"model":model,"lease_id":id,"max_concurrency":concurrency,"context_window":context})),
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
        g.direct_models.clear();
        g.backend_id = None;
        let mut snapshot = base();
        if g.snapshot["requests"].is_array() {
            snapshot["requests"] = g.snapshot["requests"].take();
            snapshot["activeRequests"] = g.snapshot["activeRequests"].take();
        }
        g.snapshot = snapshot;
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
        if model.is_empty()
            || (found.is_none() && !model.starts_with("resource:") && model != "cloud:recognition")
            || saved["modelPolicy"]["enabled"][format!("{kind}:{model}")] == false
        {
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
            service["nativeTranslation"] = json!(matches!(
                saved["recognition"]["aliyunModel"].as_str(),
                Some(
                    "qwen3.8-livetranslate-flash-realtime" | "qwen3.5-livetranslate-flash-realtime"
                )
            ));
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
    if mode == "direct" && !selected.is_empty() {
        let instance = backend_instance(app).await?;
        load_direct(app, &selected).await?;
        let mut g = current();
        g.backend_id = Some(instance);
        g.direct_models = selected;
    }
    let mut g = current();
    g.snapshot["state"] = json!("running");
    g.refresh();
    g.emit(app);
    Ok(())
}

async fn load_direct(app: &AppHandle, selected: &[(&str, String, bool)]) -> Result<(), String> {
    let models: Vec<_> = selected
        .iter()
        .filter(|(kind, _, _)| matches!(*kind, "mt" | "tts" | "asr"))
        .map(|(_, id, _)| id.clone())
        .collect();
    policy(app, "direct", &models).await?;
    for (kind, id, backup) in selected {
        let result = load(app, kind, id).await;
        let mut g = current();
        let service = &mut g.snapshot["services"][*kind];
        if *backup {
            service["fallbackReady"] = json!(result.is_ok());
        } else if let Err(message) = result {
            service["state"] = json!("failed");
            service["error"] = json!(message);
        } else {
            service["state"] = json!("ready");
            if let Some(service) = service.as_object_mut() {
                service.remove("error");
            }
        }
        g.refresh();
        g.emit(app);
    }
    Ok(())
}

fn invalidate_direct_backend(g: &mut Gateway, app: &AppHandle) {
    g.backend_id = None;
    g.lease = None;
    for (kind, _, backup) in &g.direct_models {
        let service = &mut g.snapshot["services"][*kind];
        if *backup {
            service["fallbackReady"] = json!(false);
        } else {
            service["state"] = json!("pending");
        }
    }
    g.refresh();
    g.emit(app);
}

pub(crate) async fn backend_restarted(app: &AppHandle, stopped_id: &str) {
    let _guard = LIFECYCLE.lock().await;
    let mut g = current();
    if g.snapshot["state"] == "running" && g.backend_id.as_deref() == Some(stopped_id) {
        invalidate_direct_backend(&mut g, app);
    }
}

pub(super) async fn restore_direct_backend(app: &AppHandle) -> Result<(), String> {
    if current().direct_models.is_empty() {
        return Ok(());
    }
    let _data = crate::data::access()?;
    if let Ok(instance) = backend_instance(app).await {
        if current().backend_id.as_ref() == Some(&instance) {
            return Ok(());
        }
    }
    // A cancelled request must not interrupt a restart already serving other callers.
    let app = app.clone();
    tauri::async_runtime::spawn(async move { recover_direct_backend(&app).await })
        .await
        .map_err(|error| error.to_string())?
}

async fn recover_direct_backend(app: &AppHandle) -> Result<(), String> {
    let _data = crate::data::access()?;
    let _guard = LIFECYCLE.lock().await;
    let selected = {
        let g = current();
        if g.snapshot["state"] != "running" || g.direct_models.is_empty() {
            return Ok(());
        }
        g.direct_models.clone()
    };
    let instance = match backend_instance(app).await {
        Ok(instance) => instance,
        Err(error) => {
            let live = existing_backend_instance(app).await;
            let mut g = current();
            if live.is_none() || g.backend_id != live {
                invalidate_direct_backend(&mut g, app);
            }
            return Err(error);
        }
    };
    {
        let mut g = current();
        if g.backend_id.as_ref() == Some(&instance) {
            return Ok(());
        }
        invalidate_direct_backend(&mut g, app);
    }
    load_direct(app, &selected).await?;
    current().backend_id = Some(instance);
    Ok(())
}

pub(crate) async fn direct_language_model_lease(
    app: &AppHandle,
    model: &str,
) -> Result<Option<String>, String> {
    let binding = format!("resource:{model}");
    if current().snapshot["services"]["llm"]["model"] != binding {
        return Ok(None);
    }
    restore_direct_backend(app).await?;
    let g = current();
    Ok(g.lease.clone().filter(|_| {
        g.snapshot["state"] == "running" && g.snapshot["services"]["llm"]["model"] == binding
    }))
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
        g.direct_models.clear();
        g.backend_id = None;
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

// HTTP speech needs the voice resolver in the main window. Desktop speech has already resolved it.
pub(crate) async fn dispatch(app: &AppHandle, request: &Value, inspect: bool) -> Reply {
    let inference = Inference::parse(request)?;
    if inference.kind() == "tts" {
        speech(app, request, inspect).await
    } else {
        inference::execute(app, &inference, inspect).await
    }
}

pub(crate) async fn infer(app: &AppHandle, input: &Value, inspect: bool) -> Reply {
    let request = Inference::parse(input)?;
    PendingRequest::run(request.id, async {
        if inspect && request.kind() == "tts" {
            return inference::execute(app, &request, true).await;
        }
        let entry = Request::admit(app, request.kind(), request.model).await?;
        entry.finish(inference::execute(app, &request, false).await)
    })
    .await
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
    let input = args.first().unwrap_or(&Value::Null);
    match ch {
        "model-gateway:infer" => infer(app, input, args.get(1).is_some_and(|v| *v == true)).await,
        "model-gateway:ocr-load" | "model-gateway:ocr-release" => {
            ocr::lifecycle(
                app,
                input["model"].as_str().ok_or("ocrMissing")?,
                ch == "model-gateway:ocr-load",
            )
            .await
        }
        "model-gateway:chat" => {
            let model = input["model"].as_str().ok_or("modelNotReady")?;
            let entry =
                PendingRequest::run(input["id"].as_str(), Request::admit(app, "llm", model))
                    .await?;
            entry.finish(crate::language::handle(app, ch, input).await)
        }
        "model-gateway:cancel" => {
            if let Some(id) = input.as_str() {
                if let Some(sender) = PENDING.lock().map_err(|_| "modelNotReady")?.get_mut(id) {
                    if let Some(tx) = sender.take() {
                        let _ = tx.send(());
                    }
                    return Ok(Value::Null);
                }
                let mut voices = VOICE_REQUESTS.lock().map_err(|_| "ttsUnavailable")?;
                let grant = voices
                    .iter()
                    .find(|(_, voice)| voice.caller_id.as_deref() == Some(id))
                    .map(|(permit, _)| permit.clone());
                if let Some(grant) = grant {
                    voices.remove(&grant);
                    return Ok(Value::Null);
                }
            }
            crate::language::handle(app, "app:language-model:cancel", input).await
        }
        "model-gateway:probe" => {
            let binding = input["binding"].as_str().ok_or("modelNotReady")?;
            let kind = input["capability"]
                .as_str()
                .ok_or("invalidConfiguration")?
                .to_ascii_lowercase();
            let entry =
                Request::acquire(app, if kind == "s2s" { "asr" } else { &kind }, binding).await?;
            let result = tokio::time::timeout(Duration::from_secs(25), async {
                if kind == "ocr" {
                    ocr::infer(app, binding, input, true)
                        .await
                        .map(|_| json!({}))
                } else {
                    crate::language::probe(app, input).await
                }
            })
            .await
            .unwrap_or_else(|_| Err("REQUEST_TIMEOUT".into()));
            entry.finish(result)
        }
        "model-gateway:speech-local"
            if input["kind"] == "tts"
                && input["model"]
                    .as_str()
                    .is_some_and(|s| s.starts_with("resource:") || s == "cloud:mimo-v2.5-tts") =>
        {
            let request = Inference::parse(input)?;
            let grant = args.get(1).unwrap_or(&Value::Null);
            speech_provider::execute(
                grant,
                request.model,
                inference::execute(app, &request, false),
            )
            .await
        }
        "model-gateway:voice-scope" => {
            speech_provider::handle(app, input, speech_provider::Action::Scope).await
        }
        "model-gateway:voice-library" => {
            let request = args.get(1).ok_or("invalidConfiguration")?;
            speech_provider::handle(app, input, speech_provider::Action::Library(request)).await
        }
        "model-gateway:speech-provider" => {
            let request = args.get(1).ok_or("invalidConfiguration")?;
            let permit = args.get(2).ok_or("ttsUnavailable")?;
            speech_provider::handle(
                app,
                input,
                speech_provider::Action::Synthesize(permit, request),
            )
            .await
        }
        "model-gateway:speech-begin" => {
            let model = input["model"]
                .as_str()
                .filter(|s| s.starts_with("cloud:"))
                .ok_or("modelNotReady")?;
            let caller_id = input["id"].as_str();
            let entry = PendingRequest::run(caller_id, Request::admit(app, "tts", model)).await?;
            let grant = SpeechGrant::new(model)?;
            let id = grant.id().to_owned();
            VOICE_REQUESTS.lock().map_err(|_| "ttsUnavailable")?.insert(
                id.clone(),
                VoiceRequest {
                    request: entry,
                    caller_id: caller_id.map(str::to_owned),
                    _grant: grant,
                },
            );
            let lease = id.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(300)).await;
                if let Ok(mut entries) = VOICE_REQUESTS.lock() {
                    entries.remove(&lease);
                }
            });
            Ok(json!(id))
        }
        "model-gateway:speech-end" => {
            let id = input.as_str().ok_or("invalidConfiguration")?;
            if let Some(mut voice) = VOICE_REQUESTS
                .lock()
                .map_err(|_| "ttsUnavailable")?
                .remove(id)
            {
                voice.request.status = if args.get(1).is_some_and(|v| *v == true) {
                    "completed"
                } else {
                    "failed"
                };
            }
            Ok(Value::Null)
        }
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
            drop(_guard);
            snapshot(app).await
        }
        _ => Err("invalidConfiguration".into()),
    }
}
