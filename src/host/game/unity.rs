//! Loopback control protocol shared with the bundled Nola Unity plugin.
mod install;
use super::*;
use axum::{
    extract::{DefaultBodyLimit, Path as Route, Query, State},
    http::{HeaderMap, Method, StatusCode},
    response::{IntoResponse, Response},
    routing::any,
    Json, Router,
};
use install::Installation;
use std::{
    collections::HashMap,
    sync::{Arc, LazyLock},
    time::{Duration, Instant},
};
use tokio::{
    sync::{oneshot, Mutex as AsyncMutex, Semaphore},
    task::JoinHandle,
};

const REQUIRED: &str = "unityConnectionRequired";
const STALE: StatusCode = StatusCode::CONFLICT;
const BAD: StatusCode = StatusCode::UNPROCESSABLE_ENTITY;
static ACTIVE: AsyncMutex<Option<Session>> = AsyncMutex::const_new(None);
static PENDING: LazyLock<Mutex<HashMap<String, oneshot::Sender<String>>>> =
    LazyLock::new(Default::default);

pub(super) fn supports_offline(root: &Path) -> bool {
    if !cfg!(windows) {
        return false;
    }
    let info = install::inspect(root);
    install::variant(&info).is_some()
        && (info["runtime"] != "il2cpp" || install::offline_library(&info).is_some())
        && (info["components"].as_array().is_some_and(Vec::is_empty)
            || root.join("BepInEx/plugins/Nola.GameUnity.dll").is_file())
}

pub(super) fn needs_offline_libraries(root: &Path) -> bool {
    install::inspect(root)["runtime"] == "il2cpp"
}

pub(super) fn install_offline(app: &AppHandle, stage: &Path) -> Result<(), String> {
    Installation::new(app, stage)?
        .ok_or("unityBundleInvalid")?
        .install_offline()
}

struct Session {
    state: Arc<Server>,
    listener: JoinHandle<()>,
    heartbeat: JoinHandle<()>,
    installation: Installation,
}
struct Server {
    app: AppHandle,
    token: String,
    host: String,
    settings: Value,
    limit: Semaphore,
    state: Mutex<Status>,
}
struct Status {
    snapshot: Value,
    connection: String,
    seen: Instant,
    mode: &'static str,
    epoch: u64,
    applied: bool,
    components: HashMap<String, Value>,
}
impl Status {
    fn mode(&mut self, mode: &'static str) {
        if self.mode == mode {
            return;
        }
        self.mode = mode;
        self.epoch += 1;
        self.applied = false;
        self.components.clear();
        self.snapshot["status"] = json!(match mode {
            "stopped" => "idle",
            "paused" => "paused",
            _ => "running",
        });
    }
    fn control(&self) -> Value {
        json!({"epoch":self.epoch,"mode":self.mode})
    }
    fn publish(&self, app: &AppHandle) {
        let _ = app.emit("game:unity-changed", [&self.snapshot]);
    }
}
fn snapshot(path: &Path, installation: Value) -> Value {
    json!({"path":path,"installation":installation,"connection":"idle","status":"idle","showOriginal":false,"translated":0,"applied":0})
}

async fn serve(
    State(server): State<Arc<Server>>,
    Route((token, route)): Route<(String, String)>,
    method: Method,
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
    body: axum::body::Bytes,
) -> Result<Response, StatusCode> {
    if headers.get("host").and_then(|v| v.to_str().ok()) != Some(server.host.as_str())
        || headers.contains_key("origin")
        || Sha256::digest(&token) != Sha256::digest(&server.token)
    {
        return Err(StatusCode::FORBIDDEN);
    }
    let legacy = route == "translate" && method == Method::GET;
    let input: Value = if method == Method::POST {
        serde_json::from_slice(&body).map_err(|_| BAD)?
    } else {
        Value::Null
    };
    let component = input["component"].as_str().unwrap_or_default().to_owned();
    let epoch;
    let text;
    {
        let mut s = server.state.lock().map_err(|_| STALE)?;
        if route == "hello" && method == Method::POST {
            if input["protocol"] != 1 || !s.connection.is_empty() {
                return Err(STALE);
            }
            s.connection = Uuid::new_v4().simple().to_string();
            s.seen = Instant::now();
            s.snapshot["connection"] = json!("connected");
            if let Some(obj) = s.snapshot.as_object_mut() {
                obj.remove("error");
            }
            s.publish(&server.app);
            return Ok(
                Json(json!({"connection":s.connection,"epoch":s.epoch,"mode":s.mode}))
                    .into_response(),
            );
        }
        if legacy {
            let from = query.get("from").ok_or(BAD)?;
            let to = query.get("to").ok_or(BAD)?;
            if !to.eq_ignore_ascii_case(server.settings["targetLanguage"].as_str().unwrap_or(""))
                || server.settings["sourceLanguage"] != "auto"
                    && !from.eq_ignore_ascii_case(
                        server.settings["sourceLanguage"].as_str().unwrap_or(""),
                    )
            {
                return Err(BAD);
            }
            text = query.get("text").ok_or(BAD)?.clone();
        } else {
            let offered = headers
                .get("x-nola-connection")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("");
            if s.connection.is_empty() || Sha256::digest(offered) != Sha256::digest(&s.connection) {
                return Err(StatusCode::FORBIDDEN);
            }
            s.seen = Instant::now();
            if route == "control" && method == Method::GET {
                return Ok(Json(s.control()).into_response());
            }
            if method != Method::POST || input["epoch"] != s.epoch {
                return Err(STALE);
            }
            if route == "mode-applied" {
                if input["mode"] != s.mode {
                    return Err(STALE);
                }
                s.applied = true;
                return Ok(Json(s.control()).into_response());
            }
            if component.is_empty() || component.len() > 640 || !input["revision"].is_u64() {
                return Err(BAD);
            }
            if route == "applied" {
                let row = s.components.get_mut(&component).ok_or(STALE)?;
                if row["revision"] != input["revision"]
                    || !input["receipt"].is_string()
                    || row["result"]["receipt"] != input["receipt"]
                {
                    return Err(STALE);
                }
                if row["applied"] != true {
                    row["applied"] = json!(true);
                    s.snapshot["applied"] = json!(s.snapshot["applied"].as_u64().unwrap_or(0) + 1);
                    s.publish(&server.app);
                }
                return Ok(Json(s.control()).into_response());
            }
            if route != "text" {
                return Err(StatusCode::NOT_FOUND);
            }
            text = input["text"].as_str().ok_or(BAD)?.to_owned();
            if let Some(old) = s.components.get(&component) {
                if old["revision"].as_u64() >= input["revision"].as_u64() {
                    if old["revision"] != input["revision"]
                        || old["text"] != text
                        || old["result"].is_null()
                    {
                        return Err(STALE);
                    }
                    return Ok(Json(old["result"].clone()).into_response());
                }
            }
        }
        if s.mode != "running" {
            return Err(STALE);
        }
        if text.trim().is_empty()
            || text.chars().count()
                > server.settings["maxCharacters"].as_u64().unwrap_or(200) as usize
        {
            return Err(BAD);
        }
        epoch = s.epoch;
        if !legacy {
            if s.components.len() >= 512 {
                if let Some(k) = s.components.keys().next().cloned() {
                    s.components.remove(&k);
                }
            }
            s.components.insert(component.clone(), input.clone());
        }
    }
    let _permit = server
        .limit
        .try_acquire()
        .map_err(|_| StatusCode::TOO_MANY_REQUESTS)?;
    let id = Uuid::new_v4().to_string();
    let (tx, rx) = oneshot::channel();
    PENDING.lock().map_err(|_| STALE)?.insert(id.clone(), tx);
    let result = server
        .app
        .emit_to("main", "game:unity-text", json!({"id":id,"text":text}));
    let output = if result.is_ok() {
        tokio::time::timeout(Duration::from_secs(30), rx)
            .await
            .ok()
            .and_then(Result::ok)
    } else {
        None
    };
    PENDING.lock().map_err(|_| STALE)?.remove(&id);
    let mut s = server.state.lock().map_err(|_| STALE)?;
    if epoch != s.epoch || s.mode != "running" {
        return Err(STALE);
    }
    let Some(output) = output.filter(|v| !v.is_empty()) else {
        s.components.remove(&component);
        return Err(StatusCode::BAD_GATEWAY);
    };
    let response = if legacy {
        output.into_response()
    } else {
        let row = s.components.get_mut(&component).ok_or(STALE)?;
        if row["revision"] != input["revision"] {
            return Err(STALE);
        }
        row["result"] = json!({"component":component,"epoch":epoch,"revision":input["revision"],"text":output,"receipt":Uuid::new_v4().simple().to_string()});
        Json(row["result"].clone()).into_response()
    };
    s.snapshot["translated"] = json!(s.snapshot["translated"].as_u64().unwrap_or_default() + 1);
    s.publish(&server.app);
    Ok(response)
}

async fn connect(
    app: &AppHandle,
    options: &Value,
    mut installation: Installation,
    mut snapshot: Value,
) -> Result<Session, String> {
    let socket = tokio::net::TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(err)?;
    let host = socket.local_addr().map_err(err)?.to_string();
    let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    snapshot["connection"] = json!("waiting");
    installation.config(Some(json!({"baseUrl":format!("http://{host}/{token}"),"ugui":options["ugui"],"textMeshPro":options["textMeshPro"],"maxCharacters":options["maxCharacters"]})))?;
    let state = Arc::new(Server {
        app: app.clone(),
        host,
        token,
        settings: options.clone(),
        limit: Semaphore::new(4),
        state: Mutex::new(Status {
            snapshot,
            connection: String::new(),
            seen: Instant::now(),
            mode: "stopped",
            epoch: 1,
            applied: false,
            components: HashMap::new(),
        }),
    });
    let router = Router::new()
        .route("/{token}/{route}", any(serve))
        .layer(DefaultBodyLimit::max(65536))
        .with_state(state.clone());
    let listener = tokio::spawn(async move {
        let _ = axum::serve(socket, router).await;
    });
    let monitor = state.clone();
    let heartbeat = tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(1)).await;
            let Ok(mut s) = monitor.state.lock() else {
                return;
            };
            if !s.connection.is_empty() && s.seen.elapsed() > Duration::from_secs(20) {
                s.connection.clear();
                s.snapshot["connection"] = json!("waiting");
                if s.mode != "stopped" {
                    s.snapshot["error"] = json!("unityConnectionLost");
                }
                s.mode("stopped");
                s.snapshot["showOriginal"] = json!(false);
                s.publish(&monitor.app);
            }
        }
    });
    Ok(Session {
        state,
        listener,
        heartbeat,
        installation,
    })
}

async fn control(session: &Session, command: &Value) -> Reply {
    let server = &session.state;
    let wait = {
        let mut s = server.state.lock().map_err(err)?;
        if s.connection.is_empty() && command["action"] != "stop" {
            return Err(REQUIRED.into());
        }
        let mut wait = false;
        match command["action"].as_str() {
            Some("stop") => {
                wait = !s.connection.is_empty() && s.mode != "stopped";
                s.snapshot["showOriginal"] = json!(false);
                s.mode("stopped");
            }
            Some("start") if s.mode == "stopped" => s.mode("running"),
            Some("pause") if s.mode != "stopped" => s.mode("paused"),
            Some("resume") if s.mode == "paused" => {
                let original = s.snapshot["showOriginal"] == true;
                s.mode(if original { "original" } else { "running" });
            }
            Some("showOriginal") if matches!(s.mode, "running" | "original") => {
                s.snapshot["showOriginal"] = command["enabled"].clone();
                s.mode(if command["enabled"] == true {
                    "original"
                } else {
                    "running"
                });
            }
            _ => (),
        }
        wait
    };
    if wait {
        for _ in 0..120 {
            if server.state.lock().map_err(err)?.applied {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }
    let mut s = server.state.lock().map_err(err)?;
    if wait && !s.applied {
        s.snapshot["error"] = json!("unityRestoreUnconfirmed");
    }
    s.publish(&server.app);
    Ok(s.snapshot.clone())
}
async fn disconnect(mut session: Session) -> Result<(), String> {
    let _ = control(&session, &json!({"action":"stop"})).await;
    session.listener.abort();
    session.heartbeat.abort();
    session.installation.config(None)
}
pub(super) async fn stop(_app: &AppHandle) {
    if let Some(session) = ACTIVE.lock().await.take() {
        let _ = disconnect(session).await;
    }
}
pub(super) async fn handle(app: &AppHandle, ch: &str, arg: &Value) -> Reply {
    if ch == "game:unity-result" {
        if let Some(tx) = PENDING
            .lock()
            .map_err(err)?
            .remove(arg["id"].as_str().unwrap_or_default())
        {
            let _ = tx.send(arg["result"].as_str().unwrap_or_default().to_string());
        }
        return Ok(Value::Null);
    }
    let mut active = ACTIVE.lock().await;
    if ch == "game:unity-control" {
        return control(active.as_ref().ok_or(REQUIRED)?, arg).await;
    }
    let path = PathBuf::from(
        arg.as_str()
            .or_else(|| arg["path"].as_str())
            .filter(|s| s.len() <= 4096)
            .ok_or("invalidConfiguration")?,
    );
    if ch == "game:inspect-unity-directory" {
        return Ok(install::inspect(&path));
    }
    if let Some(session) = active.as_ref() {
        let same = session.state.settings["path"] == json!(&path);
        if same && ch == "game:unity-snapshot" {
            return Ok(session.state.state.lock().map_err(err)?.snapshot.clone());
        }
        if ch == "game:unity-connect" || same && ch == "game:unity-restore" {
            if let Some(previous) = active.take() {
                disconnect(previous).await?;
            }
        }
    }
    let Some(mut ctx) = Installation::new(app, &path)? else {
        return Ok(snapshot(
            &path,
            json!({"status":"unsupported","conflicts":[]}),
        ));
    };
    let mut state = match ch {
        "game:unity-prepare" => ctx.prepare()?,
        "game:unity-restore" => ctx.restore()?,
        _ => ctx.check()?,
    };
    if state["status"] == "bundleUnavailable"
        && component::available(app, "game-unity/mono-x64/manifest.json")
    {
        state["status"] = json!("absent");
    }
    let result = snapshot(&path, state);
    if ch == "game:unity-connect" && result["installation"]["status"] == "installed" {
        let session = connect(app, arg, ctx, result).await?;
        let snapshot = session.state.state.lock().map_err(err)?.snapshot.clone();
        *active = Some(session);
        return Ok(snapshot);
    }
    Ok(result)
}
