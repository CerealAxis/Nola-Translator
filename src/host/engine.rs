use crate::{read_json, Desktop, Reply};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc,
    },
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdin, Command},
    sync::{oneshot, Mutex},
    time::timeout,
};
use uuid::Uuid;

pub fn python(app: &AppHandle) -> PathBuf {
    let name = if cfg!(windows) {
        "python.exe"
    } else {
        "bin/python3"
    };
    if cfg!(debug_assertions) {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR"));
        let built = dir
            .join("artifacts/tauri-base/engine/dist/NolaPythonEngine")
            .join(name);
        if built.is_file() {
            return built;
        }
        return dir.join(if cfg!(windows) {
            ".venv/Scripts/python.exe"
        } else {
            ".venv/bin/python3"
        });
    }
    app.path()
        .resource_dir()
        .expect("application resources")
        .join("engine")
        .join(name)
}

pub fn command(app: &AppHandle, module: &str) -> Result<Command, String> {
    let desktop = app.state::<Desktop>();
    let root = &desktop.root;
    let models = &desktop.storage;
    let binary = python(app);
    let base = binary.parent().ok_or("engineNotInstalled")?;
    let mut paths = Vec::new();
    let mut dlls = vec![base.to_path_buf()];
    let mut llama = PathBuf::new();
    if cfg!(debug_assertions) {
        paths.push(Path::new(env!("CARGO_MANIFEST_DIR")).join("engine"));
    }
    let runtimes = crate::runtimes::directory(models);
    let current = read_json(&runtimes.join("current-components.json"));
    for kind in ["onnx", "crisp", "engine", "llama"] {
        let item = &current[kind];
        let Some(path) = crate::runtimes::selected(app, &runtimes, item, kind) else {
            continue;
        };
        if kind == "llama" {
            llama = path;
            continue;
        }
        dlls.extend([
            path.clone(),
            path.join("Library/bin"),
            path.join("bin"),
            path.join("crispasr/vulkan"),
        ]);
        paths.push(path);
    }
    let code=format!("import sys,os,runpy;assert sys.version_info[:2]==(3,12);sys.path[:0]={};_nola_handles=[os.add_dll_directory(p) for p in {} if os.name=='nt' and os.path.isdir(p)];runpy.run_module('{}',run_name='__main__')", json!(paths),json!(dlls),module);
    let tmp = models.join("cache/tmp");
    std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    let mut cmd = Command::new(&binary);
    cmd.current_dir(base)
        .args(["-I", "-B", "-X", "utf8", "-u", "-c", &code])
        .env("NOLA_TRANSLATOR_MODEL_DIR", models.join("models"))
        .env("NOLA_BUNDLED_PYTHON_COMPONENTS", crate::runtimes::bundle_dir(app)
            .map(|root| root.join("python-components")).unwrap_or_default())
        .env("NOLA_TRANSLATOR_LLAMA_DIR", llama)
        .env("NOLA_TTS_DATA_ROOT", root)
        .env("NOLA_COMIC_DIR", root.join("comics"))
        .env(
            "NOLA_TEXT_PROCESSING_PATH",
            root.join("text-processing.json"),
        )
        .env("NOLA_BACKEND_JOURNAL_DIR", root.join("session-journal"))
        .env("HF_HUB_OFFLINE", "1")
        .env("TRANSFORMERS_OFFLINE", "1")
        .env("TEMP", &tmp)
        .env("TMP", &tmp)
        .env("TMPDIR", &tmp)
        .env("NOLA_TRANSLATOR_RUN_LOG_STDERR", "1")
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    Ok(cmd)
}

type Pending = Arc<Mutex<HashMap<String, (&'static str, oneshot::Sender<Reply>)>>>;

struct Engine {
    child: Child,
    input: Mutex<ChildStdin>,
    pending: Pending,
    alive: Arc<AtomicBool>,
}
#[derive(Default)]
pub struct Workers {
    engine: Mutex<Option<Arc<Engine>>>,
    backend: Mutex<Option<Backend>>,
    pub preview: Mutex<Option<(String, tokio::task::AbortHandle)>>,
}

fn state(app: &AppHandle, phase: &str) {
    let _ = app.emit(
        "engine:event",
        json!([{"type":"engineStateChanged","state":phase}]),
    );
}

impl Engine {
    async fn launch(app: &AppHandle) -> Result<Arc<Self>, String> {
        let mut child = command(app, "nola_translator_engine")?
            .stdin(Stdio::piped())
            .spawn()
            .map_err(|e| e.to_string())?;
        let input = Mutex::new(child.stdin.take().ok_or("engineNotInstalled")?);
        let mut lines = BufReader::new(child.stdout.take().ok_or("engineNotInstalled")?).lines();
        let pending = Pending::default();
        let alive = Arc::new(AtomicBool::new(true));
        let worker = Arc::new(Self {
            child,
            input,
            pending: pending.clone(),
            alive: alive.clone(),
        });
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            while let Ok(Some(line)) = lines.next_line().await {
                let Ok(event) = serde_json::from_str::<Value>(&line) else {
                    continue;
                };
                if event["protocolVersion"] != 1 {
                    continue;
                }
                let Some(id) = event["requestId"].as_str() else {
                    continue;
                };
                let Some(kind) = event["type"].as_str() else {
                    continue;
                };
                let mut requests = pending.lock().await;
                if requests.get(id).is_some_and(|(expected, _)| {
                    kind == "error" || (*expected == kind && event["state"] != "loading")
                }) {
                    if let Some((_, tx)) = requests.remove(id) {
                        let _ = tx.send(if kind == "error" {
                            Err(event["code"].as_str().unwrap_or("engineError").into())
                        } else {
                            Ok(event.clone())
                        });
                    }
                }
                drop(requests);
                if matches!(
                    kind,
                    "modelProgress" | "resourceChanged" | "modelsPrewarmed" | "error"
                ) {
                    let _ = app.emit("engine:event", json!([event]));
                }
            }
            pending.lock().await.clear();
            if alive.swap(false, Ordering::SeqCst) {
                state(&app, "failed");
            }
        });
        worker
            .request(
                "hello",
                json!({"clientVersion":env!("CARGO_PKG_VERSION")}),
                "ready",
            )
            .await?;
        Ok(worker)
    }

    async fn request(&self, command: &str, mut data: Value, expected: &'static str) -> Reply {
        let id = Uuid::new_v4().to_string();
        data["requestId"] = json!(id);
        data["protocolVersion"] = json!(1);
        data["type"] = json!(command);
        data.as_object_mut().unwrap().retain(|_, v| !v.is_null());
        let mut bytes = serde_json::to_vec(&data).map_err(|e| e.to_string())?;
        if bytes.len() >= 4 * 1024 * 1024 {
            return Err("invalidMessage".into());
        }
        bytes.push(b'\n');
        let (tx, rx) = oneshot::channel();
        self.pending.lock().await.insert(id.clone(), (expected, tx));
        let seconds = if command == "prewarmModels" { 1800 } else { 90 };
        let response = timeout(Duration::from_secs(seconds), async {
            self.input
                .lock()
                .await
                .write_all(&bytes)
                .await
                .map_err(|e| e.to_string())?;
            rx.await.map_err(|_| "engineExited")?
        })
        .await;
        self.pending.lock().await.remove(&id);
        response.map_err(|_| "REQUEST_TIMEOUT")?
    }
}
impl Drop for Engine {
    fn drop(&mut self) {
        self.alive.store(false, Ordering::SeqCst);
        let _ = self.child.start_kill();
    }
}

pub async fn restart(app: &AppHandle) -> Result<(), String> {
    crate::realtime::stop(app).await;
    let workers = app.state::<Workers>();
    if let Some(worker) = workers.engine.lock().await.take() {
        let _ = timeout(
            Duration::from_secs(2),
            worker.request("shutdown", json!({}), "shutdownComplete"),
        )
        .await;
    }
    let stopped = {
        let mut slot = workers.backend.lock().await;
        if let Some(worker) = slot.as_mut() {
            timeout(Duration::from_secs(5), worker.child.kill())
                .await
                .map_err(|_| "engineShutdownTimeout".to_owned())?
                .map_err(|error| error.to_string())?;
        }
        slot.take().map(|worker| worker.id)
    };
    state(app, "stopped");
    if let Some(id) = stopped {
        crate::gateway::backend_restarted(app, &id).await;
    }
    Ok(())
}

pub async fn handle(app: &AppHandle, ch: &str, args: &[Value]) -> Reply {
    if matches!(
        ch,
        "engine:stop-session"
            | "engine:set-session-paused"
            | "engine:resolve-playback"
            | "engine:control-speech"
    ) {
        return crate::realtime::control(app, ch, args).await;
    }
    if ch == "engine:session-snapshot" {
        return Ok(crate::realtime::snapshot().await);
    }
    let workers = app.state::<Workers>();
    let mut slot = workers.engine.lock().await;
    if slot
        .as_ref()
        .is_some_and(|e| !e.alive.load(Ordering::SeqCst))
    {
        slot.take();
    }
    if ch == "engine:get-state" {
        return Ok(json!(if slot.is_some() { "ready" } else { "stopped" }));
    }
    if slot.is_none() {
        state(app, "starting");
        let engine = Engine::launch(app)
            .await
            .inspect_err(|_| state(app, "failed"))?;
        *slot = Some(engine);
        state(app, "ready");
    }
    let engine = slot.as_ref().unwrap().clone();
    drop(slot);
    let a = args.first().unwrap_or(&Value::Null);
    let b = args.get(1);
    let c = args.get(2);
    if ch == "engine:list-devices" {
        let (devices, processes) = tokio::join!(
            engine.request("listDevices", json!({}), "devices"),
            list_process_audio_sources(app),
        );
        let mut event = devices?;
        let endpoints = event["devices"].as_array_mut().ok_or("invalidMessage")?;
        endpoints.extend(processes.unwrap_or_default());
        return Ok(event["devices"].take());
    }
    let (cmd, body, expected) = match ch {
        "engine:ensure-ready" => return Ok(json!("ready")),
        "engine:list-compute-devices" => ("listComputeDevices", json!({}), "computeDevices"),
        "engine:list-resources" => ("listResources", json!({}), "resources"),
        "engine:manage-resource" => {
            let catalog = engine
                .request("listResources", json!({}), "resources")
                .await?;
            let kind = catalog["resources"]
                .as_array()
                .and_then(|items| items.iter().find(|item| item["resourceId"] == *a))
                .and_then(|item| item["kind"].as_str());
            let network = if b.and_then(Value::as_str) == Some("install") {
                crate::download_network::engine_settings(app).await
            } else {
                crate::settings(app)["network"].clone()
            };
            // The vision backend owns these models and publishes their state to listResources.
            if matches!(kind, Some("ocrModel" | "detectModel" | "inpaintModel")) {
                let (method, route) = match b.and_then(Value::as_str) {
                    Some("install") => (reqwest::Method::POST, "screen/ocr/install"),
                    Some("cancel") => (reqwest::Method::DELETE, "screen/ocr/install"),
                    Some("remove") => (reqwest::Method::DELETE, "screen/ocr"),
                    _ => return Err("invalidMessage".into()),
                };
                let mut request = backend(app, method.clone(), route)
                    .await?
                    .query(&[("resource_id", a.as_str().ok_or("invalidMessage")?)]);
                if method == reqwest::Method::POST {
                    request = request.json(&json!({"source":c,"network":network}));
                }
                let mut result = response(request).await?;
                return Ok(result["resource"].take());
            }
            (
                "manageResource",
                json!({"resourceId":a,"action":b,"downloadSource":c,"network":network}),
                "resourceActionResult",
            )
        }
        "model:configure" => (
            "configureModel",
            json!({"resourceId":a,"configuration":b}),
            "resourceActionResult",
        ),
        "hub:inspect" => ("inspectHubRepo", json!({"repo":a}), "hubInspect"),
        "hub:install" => (
            "installHubRepo",
            json!({"repo":a,"slot":b,"downloadSource":c,"network":crate::download_network::engine_settings(app).await}),
            "resourceActionResult",
        ),
        "hub:search" => (
            "searchHubModels",
            json!({"query":a,"limit":20,"cursor":c,
            "slot":match b.and_then(Value::as_str){Some("asr")=>Some("recognition"),Some("mt")=>Some("translation"),_=>None},
            "weightFormat":b.filter(|v|**v=="quant").map(|_|"gguf")}),
            "hubModels",
        ),
        "engine:prewarm-models" => {
            let mut config = a.clone();
            let map = config.as_object_mut().ok_or("invalidMessage")?;
            for key in ["recordingPath", "speechRelay", "browserTimeline"] {
                map.remove(key);
            }
            for key in [
                "recognitionOptions",
                "translationOptions",
                "fallbackTranslationOptions",
            ] {
                if let Some(obj) = map.get_mut(key).and_then(Value::as_object_mut) {
                    obj.remove("apiKey");
                }
            }
            ("prewarmModels", json!({"config":config}), "modelsPrewarmed")
        }
        _ => return Err(format!("Unsupported engine channel: {ch}")),
    };
    let mut event = engine.request(cmd, body, expected).await?;
    if let Some(map) = event.as_object_mut() {
        for k in ["requestId", "type", "protocolVersion"] {
            map.remove(k);
        }
    }
    match expected {
        "resourceActionResult" => Ok(event["resource"].take()),
        _ => Ok(event),
    }
}

async fn list_process_audio_sources(app: &AppHandle) -> Result<Vec<Value>, String> {
    let request = backend(app, reqwest::Method::GET, "audio/processes").await?;
    let body = response(request.timeout(Duration::from_secs(5))).await?;
    let processes = body["processes"].as_array().ok_or("invalidMessage")?;
    Ok(processes
        .iter()
        .filter_map(|process| {
            let token = process["selection_id"].as_str()?;
            let name = process["name"].as_str()?;
            let pid = process["pid"].as_u64()?;
            Some(json!({
                "deviceId": format!("process:{token}"),
                "kind": "processAudio",
                "name": format!("{name} ({pid})"),
                "isDefault": false,
            }))
        })
        .collect())
}

pub(crate) static COMPUTE_REVISION: AtomicU64 = AtomicU64::new(1);

struct Backend {
    compute_revision: u64,
    id: String,
    child: Child,
    address: String,
    token: String,
}

pub async fn backend(
    app: &AppHandle,
    method: reqwest::Method,
    route: &str,
) -> Result<reqwest::RequestBuilder, String> {
    let workers = app.state::<Workers>();
    let mut slot = workers.backend.lock().await;
    if let Some(worker) = slot.as_mut() {
        if worker
            .child
            .try_wait()
            .map_err(|e| e.to_string())?
            .is_some()
        {
            *slot = None
        }
    }
    if slot.is_none() {
        let id = Uuid::new_v4().to_string();
        let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
        let mut child = command(app, "nola_translator_engine.backend")?
            .env("NOLA_BACKEND_CONTROL_TOKEN", &token)
            .env("NOLA_BACKEND_INSTANCE_ID", &id)
            .stdin(Stdio::null())
            .spawn()
            .map_err(|e| e.to_string())?;
        let mut lines = BufReader::new(child.stdout.take().ok_or("engineNotInstalled")?).lines();
        let address = timeout(Duration::from_secs(60), async {
            while let Ok(Some(line)) = lines.next_line().await {
                let Ok(f) = serde_json::from_str::<Value>(&line) else {
                    continue;
                };
                if f["type"] != "ready" {
                    continue;
                }
                if f["instance_id"] != id || f["protocol_version"] != 2 {
                    break;
                }
                let addr = f["address"]
                    .as_str()?
                    .parse::<std::net::SocketAddr>()
                    .ok()?;
                if addr.ip().is_loopback() {
                    return Some(addr.to_string());
                }
                break;
            }
            None
        })
        .await
        .ok()
        .flatten()
        .ok_or("realtimeBackendUnavailable")?;
        tauri::async_runtime::spawn(
            async move { while let Ok(Some(_)) = lines.next_line().await {} },
        );
        *slot = Some(Backend {
            compute_revision: 0,
            id,
            child,
            address,
            token,
        });
    }
    let worker = slot.as_mut().unwrap();
    let revision = COMPUTE_REVISION.load(Ordering::Acquire);
    if worker.compute_revision != revision {
        let settings = crate::settings(app);
        if let Some(compute) = settings["compute"].as_object() {
            response(
                app.state::<Desktop>()
                    .client
                    .put(format!("http://{}/api/v2/gateway/compute", worker.address))
                    .bearer_auth(&worker.token)
                    .timeout(Duration::from_secs(15))
                    .json(compute),
            )
            .await?;
        }
        worker.compute_revision = revision;
    }
    Ok(app
        .state::<Desktop>()
        .client
        .request(
            method,
            format!("http://{}/api/v2/{}", worker.address, route),
        )
        .bearer_auth(&worker.token))
}
pub(crate) async fn backend_instance(app: &AppHandle) -> Result<String, String> {
    let _ = backend(app, reqwest::Method::GET, "gateway/capabilities").await?;
    app.state::<Workers>()
        .backend
        .lock()
        .await
        .as_ref()
        .map(|b| b.id.clone())
        .ok_or_else(|| "realtimeBackendUnavailable".into())
}

pub(crate) async fn existing_backend_instance(app: &AppHandle) -> Option<String> {
    let workers = app.state::<Workers>();
    let mut slot = workers.backend.lock().await;
    let worker = slot.as_mut()?;
    matches!(worker.child.try_wait(), Ok(None)).then(|| worker.id.clone())
}

// Native inference commands return a single cause to the desktop. Preserve the
// specific reason before falling back to the broad v2 transport code.
pub(crate) fn inference_error_code(error: &Value) -> Option<&'static str> {
    let stage = error["stage"].as_str().unwrap_or_default();
    let reason = error["message_key"].as_str().unwrap_or_default();
    let provider = error["provider_code"].as_str().unwrap_or_default();
    match (stage, reason, provider) {
        (_, "gateway.WORKER_OOM", _) | (_, _, "memory_budget") => Some("modelOutOfMemory"),
        ("asr", "pipeline.recognitionOutputLimit", _) | ("asr", _, "output_limit") => Some("recognitionOutputLimit"),
        ("mt", _, "output_limit") => Some("translationOutputTooLong"),
        (_, "gateway.MODEL_INTEGRITY", _) => Some("modelWeightsInvalid"),
        (_, "gateway.MODEL_NOT_INSTALLED", _) => Some("modelMissing"),
        (_, "gateway.LOAD_FAILED", _) => Some("modelLoadFailed"),
        (_, "gateway.RESOURCE_EXHAUSTED", _) => Some("resourceUnavailable"),
        (_, "gateway.LEASE_CONFLICT", _) => Some("resourceBusy"),
        (_, "gateway.WORKER_EXITED", _) => Some("engineTransportUnavailable"),
        (_, "glossaryBudgetExceeded", _) | (_, _, "glossaryBudgetExceeded") => Some("glossaryBudgetExceeded"),
        (_, "glossaryUnsupported", _) | (_, _, "glossaryUnsupported") => Some("glossaryUnsupported"),
        (_, _, "authentication_failed") => Some("invalidCredential"),
        ("asr", "pipeline.recognitionClosed", _) => Some("recognitionClosed"),
        ("asr", "pipeline.recognitionTimeout", _) => Some("recognitionTimeout"),
        ("asr", "pipeline.recognitionUnauthorized", _) => Some("invalidCredential"),
        ("asr", "pipeline.recognitionInsufficientBalance", _) => Some("cloudRecognitionInsufficientBalance"),
        ("asr", "pipeline.recognitionRateLimited", _) => Some("cloudRecognitionRateLimited"),
        ("asr", "pipeline.recognitionNetworkError", _) => Some("recognitionNetworkUnavailable"),
        ("asr", "pipeline.finalRecognitionQueueFull" | "pipeline.recognitionBufferOverflow", _) => Some("recognitionBufferOverflow"),
        ("asr", "gateway.TIMEOUT", _) | ("asr", _, "request_timeout") => Some("recognitionTimeout"),
        ("asr", _, "rate_limited") => Some("cloudRecognitionRateLimited"),
        ("asr", _, "network_unavailable") => Some("recognitionNetworkUnavailable"),
        ("asr", "gateway.PROVIDER_ERROR", _) => Some("recognitionFailed"),
        ("mt", "gateway.TIMEOUT", _) | ("mt", _, "request_timeout") => Some("translationTimeout"),
        ("mt", _, "rate_limited") => Some("translationRateLimited"),
        ("mt", _, "network_unavailable") => Some("translationNetworkUnavailable"),
        ("mt", "translation.failed" | "gateway.PROVIDER_ERROR", _) => Some("translationFailed"),
        ("tts", "gateway.synthesisFailed" | "gateway.PROVIDER_ERROR", _) => Some("synthesisFailed"),
        ("playback", "pipeline.playbackUnknown", _) => Some("playbackUnconfirmed"),
        ("playback", "s2sAudioResponseFailed", _) => Some("synthesisFailed"),
        ("playback", "s2sPlaybackAckTimeout", _) => Some("playbackUnconfirmed"),
        ("playback", "s2sAudioOwnerDetached" | "s2sAudioOwnerMissing" | "s2sAudioSinkFailed", _) => Some("audioPlaybackUnavailable"),
        ("playback", _, _) if error["code"] == "PROTOCOL_ERROR" => Some("protocolValidationFailed"),
        ("asr", _, _) if error["scope"] == "task" => Some("recognitionFailed"),
        ("mt", _, _) if error["scope"] == "task" => Some("translationFailed"),
        _ => None,
    }
}

pub async fn response(request: reqwest::RequestBuilder) -> Reply {
    let response = request.send().await.map_err(|e| e.to_string())?;
    let code = response.status();
    if code.as_u16() == 204 {
        return Ok(Value::Null);
    }
    let body = response.json::<Value>().await.map_err(|e| e.to_string())?;
    if code.is_success() {
        Ok(body)
    } else {
        Err(inference_error_code(&body["error"])
            .or(body["error"]["code"].as_str())
            .or(body["detail"].as_str())
            .unwrap_or("backendError")
            .to_string())
    }
}
