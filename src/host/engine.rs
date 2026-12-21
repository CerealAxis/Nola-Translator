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
        let Some(path) = crate::runtimes::selected(&runtimes, item, kind) else {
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

type Pending = Arc<Mutex<HashMap<String, (&'static str, oneshot::Sender<Reply>, Option<String>)>>>;

#[derive(Default)]
struct PauseClock {
    since: Option<i64>,
    duration: i64,
}
impl PauseClock {
    fn set(&mut self, paused: bool, now: i64) {
        if paused {
            self.since.get_or_insert(now);
        } else if let Some(start) = self.since.take() {
            self.duration += (now - start).max(0);
        }
    }
}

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
    pub session: Arc<Mutex<Value>>,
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
        let session = app.state::<Workers>().session.clone();
        let root = app.state::<Desktop>().root.clone();
        tauri::async_runtime::spawn(async move {
            let mut pauses = PauseClock::default();
            while let Ok(Some(line)) = lines.next_line().await {
                let Ok(mut event) = serde_json::from_str::<Value>(&line) else {
                    continue;
                };
                if event["protocolVersion"] != 1 {
                    continue;
                }
                let Some(id) = event["requestId"].as_str() else {
                    continue;
                };
                let Some(kind) = event["type"].as_str().map(str::to_owned) else {
                    continue;
                };
                let mut requests = pending.lock().await;
                let matched = requests.get(id).is_some_and(|(expected, _, _)| {
                    kind == "error" || (*expected == kind && event["state"] != "loading")
                });
                let request = if matched { requests.remove(id) } else { None };
                drop(requests);
                let kind = kind.as_str();
                let now = chrono::Utc::now().timestamp_millis();
                let mut save_result = Ok(());
                if matches!(
                    kind,
                    "caption" | "status" | "sessionStopped" | "sessionStarted"
                ) {
                    let mut data = session.lock().await;
                    if kind == "sessionStarted" {
                        let meeting = request.as_ref().and_then(|(_, _, id)| id.as_deref());
                        event["meetingId"] = json!(meeting);
                        pauses = PauseClock::default();
                        *data = json!({"sessionId":event["sessionId"],"meetingId":meeting,"status":"running",
                            "startedAtMs":now,"segments":[],"elapsedMs":0});
                    } else if data["sessionId"] == event["sessionId"] && !data.is_null() {
                        if let Some(meeting) = data["meetingId"].as_str() {
                            if kind == "sessionStopped" {
                                save_result = crate::stores::finish(&root, meeting, false);
                            } else if kind == "caption" {
                                save_result =
                                    crate::stores::record(&root, meeting, &event["segment"]);
                            }
                        }
                        match kind {
                            "sessionStopped" => *data = Value::Null,
                            "status"
                                if event["code"] == "paused" || event["code"] == "listening" =>
                            {
                                let stopped = event["code"] == "paused";
                                pauses.set(stopped, now);
                                data["status"] = json!(if stopped { "paused" } else { "running" });
                                data["pausedAt"] = json!(pauses.since);
                                data["pausedMs"] = json!(pauses.duration);
                            }
                            "caption" => {
                                if let Some(rows) = data["segments"].as_array_mut() {
                                    let segment = &event["segment"];
                                    if let Some(row) = rows
                                        .iter_mut()
                                        .find(|r| r["segmentId"] == segment["segmentId"])
                                    {
                                        if segment["revision"].as_u64() > row["revision"].as_u64() {
                                            *row = segment.clone();
                                        }
                                    } else {
                                        rows.push(segment.clone());
                                    }
                                    rows.sort_by_key(|row| {
                                        row["startedAtMs"].as_i64().unwrap_or_default()
                                    });
                                    if rows.len() > 2048 {
                                        rows.drain(..rows.len() - 2048);
                                    }
                                }
                            }
                            _ => (),
                        }
                    }
                }
                if let Err(error) = &save_result {
                    eprintln!("Could not persist session: {error}");
                }
                if let Some((_, tx, _)) = request {
                    let _ = tx.send(if kind == "error" {
                        Err(event["code"].as_str().unwrap_or("engineError").into())
                    } else {
                        save_result.map(|_| event.clone())
                    });
                }
                if matches!(
                    kind,
                    "caption"
                        | "sessionStarted"
                        | "sessionStopped"
                        | "modelProgress"
                        | "resourceChanged"
                        | "status"
                        | "modelsPrewarmed"
                        | "error"
                ) {
                    let _ = app.emit("engine:event", json!([event]));
                }
            }
            pending.lock().await.clear();
            if alive.swap(false, Ordering::SeqCst) {
                if crate::realtime::active().await {
                    state(&app, "failed");
                    return;
                }
                let mut data = session.lock().await;
                if let Some(id) = data["meetingId"].as_str() {
                    if let Err(error) = crate::stores::finish(&root, id, true) {
                        eprintln!("Session interrupted: {error}");
                    }
                }
                *data = Value::Null;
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
        let meeting = data
            .as_object_mut()
            .and_then(|m| m.remove("meetingId"))
            .and_then(|v| v.as_str().map(str::to_owned));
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
        self.pending
            .lock()
            .await
            .insert(id.clone(), (expected, tx, meeting));
        let seconds = if matches!(command, "startSession" | "prewarmModels") {
            1800
        } else {
            90
        };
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

pub async fn restart(app: &AppHandle) {
    crate::realtime::stop(app).await;
    let workers = app.state::<Workers>();
    if let Some(worker) = workers.engine.lock().await.take() {
        let _ = timeout(
            Duration::from_secs(2),
            worker.request("shutdown", json!({}), "shutdownComplete"),
        )
        .await;
        let mut data = workers.session.lock().await;
        if let Some(id) = data["meetingId"].as_str() {
            if let Err(error) = crate::stores::finish(&app.state::<Desktop>().root, id, true) {
                eprintln!("Session interrupted: {error}");
            }
        }
        *data = Value::Null;
    }
    workers.backend.lock().await.take();
    state(app, "stopped");
}

pub async fn handle(app: &AppHandle, ch: &str, args: &[Value]) -> Reply {
    if matches!(
        ch,
        "engine:stop-session"
            | "engine:set-session-paused"
            | "engine:resolve-playback"
            | "engine:control-speech"
    ) {
        if let Some(result) = crate::realtime::control(app, ch, args).await {
            return result;
        }
    }
    let workers = app.state::<Workers>();
    if ch == "engine:session-snapshot" {
        let mut value = workers.session.lock().await.clone();
        if let Some(start) = value["startedAtMs"].as_i64() {
            let at = value["pausedAt"]
                .as_i64()
                .unwrap_or_else(|| chrono::Utc::now().timestamp_millis());
            value["elapsedMs"] =
                json!((at - start - value["pausedMs"].as_i64().unwrap_or(0)).max(0));
            if let Some(object) = value.as_object_mut() {
                object.remove("pausedMs");
                object.remove("pausedAt");
            }
        }
        return Ok(value);
    }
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
    let root = &app.state::<Desktop>().root;
    let mut meeting = None;
    if matches!(ch, "engine:stop-session" | "engine:set-session-paused") {
        if !a.is_string() || workers.session.lock().await["sessionId"] != *a {
            return Err("sessionNotRunning".into());
        }
        if ch == "engine:set-session-paused" && !b.is_some_and(Value::is_boolean) {
            return Err("invalidConfiguration".into());
        }
    }
    let (cmd, body, expected) = match ch {
        "engine:ensure-ready" => return Ok(json!("ready")),
        "engine:list-devices" => ("listDevices", json!({}), "devices"),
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
            let network = &crate::settings(app)["network"];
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
            json!({"repo":a,"slot":b,"downloadSource":c}),
            "resourceActionResult",
        ),
        "hub:search" => (
            "searchHubModels",
            json!({"query":a,"limit":20,"cursor":c,
            "slot":match b.and_then(Value::as_str){Some("asr")=>Some("recognition"),Some("mt")=>Some("translation"),_=>None},
            "weightFormat":b.filter(|v|**v=="quant").map(|_|"gguf")}),
            "hubModels",
        ),
        "engine:start-session" | "engine:prewarm-models" => {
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
            if ch == "engine:start-session" {
                if !workers.session.lock().await.is_null() {
                    return Err("sessionAlreadyRunning".into());
                }
                if config["audioSource"]["kind"] == "browserTab"
                    || config["targetLanguages"]
                        .as_array()
                        .is_none_or(|v| v.len() > 3)
                {
                    return Err("invalidConfiguration".into());
                }
                crate::auth::apply_credentials(app, &mut config)?;
                meeting = crate::stores::begin_realtime_session(root, &mut config)?;
                (
                    "startSession",
                    json!({"config":config,"meetingId":meeting}),
                    "sessionStarted",
                )
            } else {
                ("prewarmModels", json!({"config":config}), "modelsPrewarmed")
            }
        }
        "engine:stop-session" => ("stopSession", json!({"sessionId":a}), "sessionStopped"),
        "engine:set-session-paused" => (
            "setSessionPaused",
            json!({"sessionId":a,"paused":b}),
            "status",
        ),
        _ => return Err(format!("Unsupported engine channel: {ch}")),
    };
    let mut event = engine.request(cmd, body, expected).await.inspect_err(|_| {
        if let Some(id) = meeting.as_deref() {
            if let Err(error) = crate::stores::abandon(root, id) {
                eprintln!("Session cleanup failed: {error}");
            }
        }
    })?;
    if let Some(map) = event.as_object_mut() {
        for k in ["requestId", "type", "protocolVersion"] {
            map.remove(k);
        }
    }
    match expected {
        "devices" => Ok(event["devices"].take()),
        "sessionStarted" => Ok(json!({"sessionId":event["sessionId"],"meetingId":meeting})),
        "resourceActionResult" => Ok(event["resource"].take()),
        "sessionStopped" | "status" => Ok(Value::Null),
        _ => Ok(event),
    }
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
