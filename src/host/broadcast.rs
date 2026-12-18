use crate::{data, read_json, Desktop, Reply};
use axum::{
    extract::{ConnectInfo, State},
    http::{header, HeaderMap, StatusCode, Uri},
    response::{
        sse::{Event, KeepAlive, Sse},
        IntoResponse, Response,
    },
    Router,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use network_interface::{Addr, NetworkInterface, NetworkInterfaceConfig};
use ring::{
    hmac,
    rand::{SecureRandom, SystemRandom},
};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    convert::Infallible,
    net::{Ipv4Addr, SocketAddr},
    sync::LazyLock,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};
use tokio::{
    net::TcpListener,
    sync::{broadcast, Mutex},
    task::JoinHandle,
};

#[derive(Clone, PartialEq)]
struct Network {
    ip: Ipv4Addr,
    mask: Ipv4Addr,
    name: String,
    mac: Option<String>,
}
fn networks() -> Vec<Network> {
    static IGNORE: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new("(?i)loopback|virtual|vmware|clash|wintun|vpn|tailscale|hyper-v|vethernet|docker|utun|wireguard|zerotier|^tun|^tap").unwrap()
    });
    let mut found = vec![];
    for net in NetworkInterface::show().unwrap_or_default() {
        if net.internal || IGNORE.is_match(&net.name) {
            continue;
        }
        for address in net.addr {
            let Addr::V4(addr) = address else { continue };
            if let Some(mask) = addr
                .netmask
                .filter(|m| !m.is_unspecified() && addr.ip.is_private())
            {
                found.push(Network {
                    ip: addr.ip,
                    mask,
                    name: net.name.clone(),
                    mac: net.mac_addr.clone(),
                })
            }
        }
    }
    found
}
fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}
fn random(n: usize) -> Result<Vec<u8>, String> {
    let mut bytes = vec![0; n];
    SystemRandom::new()
        .fill(&mut bytes)
        .map_err(|_| "randomUnavailable")?;
    Ok(bytes)
}
struct Server {
    task: JoinHandle<()>,
    address: SocketAddr,
    network: Option<Network>,
    routes: HashMap<String, String>,
    channels: HashMap<String, broadcast::Sender<Value>>,
    config: Value,
    latest: HashMap<String, Value>,
}
impl Drop for Server {
    fn drop(&mut self) {
        self.task.abort()
    }
}
#[derive(Default)]
struct Output {
    obs: Option<Server>,
    lan: Option<Server>,
}
static OUTPUT: LazyLock<Mutex<Output>> = LazyLock::new(Default::default);
fn changed(app: &AppHandle) {
    let _ = app.emit_to("main", "share:changed", Vec::<Value>::new());
}
struct Subscriber(AppHandle);
impl Drop for Subscriber {
    fn drop(&mut self) {
        changed(&self.0)
    }
}
fn event_stream(
    rx: broadcast::Receiver<Value>,
    initial: Option<Value>,
    guard: Option<Subscriber>,
) -> Response {
    let cutoffs = json!({"face":now()});
    let stream = futures_util::stream::unfold(
        (rx, initial, guard, cutoffs),
        |(mut rx, mut initial, guard, mut cutoffs)| async move {
            loop {
                let mut value = match initial.take() {
                    Some(v) => v,
                    None => rx.recv().await.ok()?,
                };
                if guard.is_some() {
                    if value["paused"] == true {
                        cutoffs = json!({"face":now()});
                    }
                    if let Some(clocks) = value["clocks"].as_object() {
                        if value["at"].as_i64() > cutoffs["face"].as_i64() {
                            for (lane, clock) in clocks {
                                if cutoffs[lane].is_null() {
                                    cutoffs[lane] = clock.clone();
                                }
                            }
                        }
                        continue;
                    }
                    if value["id"].is_string() {
                        let lane = value["lane"].as_str().unwrap_or_default();
                        if !matches!((value["started"].as_f64(),cutoffs[lane].as_f64()),(Some(start),Some(min)) if start>=min)
                        {
                            continue;
                        }
                        let fields = value.as_object_mut()?;
                        fields.remove("started");
                        fields.remove("lane");
                    }
                }
                return Some((
                    Ok::<_, Infallible>(Event::default().data(value.to_string())),
                    (rx, None, guard, cutoffs),
                ));
            }
        },
    );
    Sse::new(stream)
        .keep_alive(KeepAlive::new().interval(Duration::from_secs(15)))
        .into_response()
}
async fn serve(
    State((app, obs)): State<(AppHandle, bool)>,
    ConnectInfo(remote): ConnectInfo<SocketAddr>,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    let missing = || StatusCode::NOT_FOUND.into_response();
    let mut state = OUTPUT.lock().await;
    let Some(server) = (if obs { &mut state.obs } else { &mut state.lan }) else {
        return missing();
    };
    let host = server.address.to_string();
    if headers.get(header::HOST).and_then(|s| s.to_str().ok()) != Some(host.as_str())
        || headers
            .get(header::ORIGIN)
            .is_some_and(|s| *s != format!("http://{host}"))
        || uri.query().is_some()
    {
        return missing();
    }
    if let Some(net) = &server.network {
        let std::net::IpAddr::V4(ip) = remote.ip() else {
            return missing();
        };
        if (u32::from(ip) ^ u32::from(net.ip)) & u32::from(net.mask) != 0
            || server.config["expires"]
                .as_i64()
                .is_some_and(|t| t <= now())
        {
            return missing();
        }
    } else if !remote.ip().is_loopback() {
        return missing();
    }
    let (token, action) = uri
        .path()
        .trim_start_matches('/')
        .split_once('/')
        .unwrap_or((uri.path().trim_start_matches('/'), ""));
    let Some(id) = server.routes.get(token).cloned() else {
        return missing();
    };
    let response=match (obs,action){
        (true,"")=>axum::response::Html(include_str!("../shared/obs.html")).into_response(),
        (false,"")=>axum::response::Html(format!(r#"<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>Nola Translator</title><link rel="stylesheet" href="/{token}/viewer.css"><script type="module" src="/{token}/viewer.js"></script></head><body><div id="root"></div></body></html>"#)).into_response(),
        (false,"viewer.js"|"viewer.css")=>{
            let Some(asset)=app.asset_resolver().get(action.to_owned()) else{return missing()};
            let mime=if action=="viewer.js"{"text/javascript; charset=utf-8"}else{"text/css; charset=utf-8"};
            ([(header::CONTENT_TYPE,mime)],asset.bytes().to_vec()).into_response()
        }
        (false,"info")=>axum::Json(json!({"title":server.config["title"],"languages":server.config["languages"]})).into_response(),
        (false,"stream")|(true,"events")=>{
            let tx=server.channels.entry(id.clone()).or_insert_with(||broadcast::channel(64).0);
            if tx.receiver_count()>=64{return missing()}
            let rx=tx.subscribe();
            let guard=if obs{None}else{changed(&app);Some(Subscriber(app.clone()))};
            event_stream(rx,server.latest.get(&id).cloned(),guard)
        }
        _=>return missing()
    };
    let policy = if obs {
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'"
    } else {
        "default-src 'none'; script-src 'self'; img-src data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'"
    };
    (
        [
            (header::CACHE_CONTROL, "no-store"),
            (header::REFERRER_POLICY, "no-referrer"),
            (header::CONTENT_SECURITY_POLICY, policy),
        ],
        response,
    )
        .into_response()
}
async fn start(app: &AppHandle, net: Option<Network>, port: u16) -> Result<Server, String> {
    let obs = net.is_none();
    let ip = net.as_ref().map(|n| n.ip).unwrap_or(Ipv4Addr::LOCALHOST);
    let socket = if obs && port == 0 {
        match TcpListener::bind((ip, 17836)).await {
            Ok(s) => Ok(s),
            Err(_) => TcpListener::bind((ip, 0)).await,
        }
    } else {
        TcpListener::bind((ip, port)).await
    }
    .map_err(|e| e.to_string())?;
    let address = socket.local_addr().map_err(|e| e.to_string())?;
    let router = Router::new()
        .fallback(axum::routing::get(serve))
        .with_state((app.clone(), obs));
    let task = tokio::spawn(async move {
        let _ = axum::serve(
            socket,
            router.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await;
    });
    Ok(Server {
        task,
        address,
        network: net,
        config: json!({}),
        routes: HashMap::new(),
        channels: HashMap::new(),
        latest: HashMap::new(),
    })
}
async fn obs(app: &AppHandle, state: &mut Output, config: &Value) -> Reply {
    let file = if cfg!(debug_assertions) {
        app.state::<Desktop>().root.clone()
    } else {
        app.path()
            .data_dir()
            .map_err(|e| e.to_string())?
            .join("Nola Translator")
    }
    .join("obs-source.json");
    let mut saved = read_json(&file);
    if !saved.is_object() || saved["secret"].as_str().is_none_or(|s| s.len() != 64) {
        saved = json!({"secret":hex::encode(random(32)?),"salts":{}})
    }
    if state.obs.is_none() {
        let port = saved["port"]
            .as_u64()
            .filter(|p| (1024..=65535).contains(p))
            .unwrap_or(0) as u16;
        state.obs = Some(start(app, None, port).await?);
    }
    let server = state.obs.as_mut().unwrap();
    saved["port"] = json!(server.address.port());
    let mut urls = json!({});
    let key = hmac::Key::new(
        hmac::HMAC_SHA256,
        saved["secret"].as_str().unwrap().as_bytes(),
    );
    let pick = &config["source"];
    let mut routes = HashMap::new();
    for channel in config["tracks"].as_array().ok_or("OBS_INVALID_FILTER")? {
        let id = channel.as_str().ok_or("OBS_INVALID_FILTER")?;
        let (scene, filter) = id.split_once(':').unwrap_or((id, ""));
        if !matches!(scene, "workspace" | "meeting") {
            return Err("OBS_INVALID_FILTER".into());
        }
        let picked = if pick["scene"] == scene {
            pick["filter"] == filter
        } else {
            filter.is_empty()
        };
        if picked && pick["scene"] == scene && pick["reset"] == true {
            saved["salts"][id] = json!(hex::encode(random(16)?));
            server.channels.remove(id);
        }
        let salt = saved["salts"][id].as_str().unwrap_or("");
        let signature = hmac::sign(&key, format!("{id}{salt}").as_bytes());
        let path = URL_SAFE_NO_PAD.encode(&signature.as_ref()[..6]);
        if picked {
            urls[scene] = json!(format!("http://{}/{path}", server.address))
        }
        routes.insert(path, id.to_string());
        let previous = server.latest.get(id);
        let workspace = scene == "workspace" && config["workspaceLayout"].is_object();
        let changed =
            workspace && server.config["workspaceLanguages"] != config["workspaceLanguages"];
        let lines = if config[scene] == true && !changed {
            previous.map(|v| v["lines"].clone()).unwrap_or(json!([]))
        } else {
            json!([])
        };
        let mut style = config["style"].clone();
        let layout = if workspace {
            style["display"] = json!("both");
            &config["workspaceLayout"]
        } else {
            &config["layout"]
        };
        let value = json!({"style":style,"layout":layout,"lines":lines});
        if let Some(tx) = server.channels.get(id) {
            let _ = tx.send(value.clone());
        }
        server.latest.insert(id.to_owned(), value);
    }
    if urls["workspace"].is_null() || urls["meeting"].is_null() {
        return Err("OBS_INVALID_FILTER".into());
    }
    data::durable(&file, &saved)?;
    server.routes = routes;
    server.config = config.clone();
    Ok(urls)
}

pub async fn handle(app: &AppHandle, ch: &str, args: &[Value]) -> Reply {
    let a = args.first().unwrap_or(&Value::Null);
    let mut state = OUTPUT.lock().await;
    if ch == "obs:configure" {
        return obs(app, &mut state, a).await;
    }
    if ch == "obs:lines" {
        if let Some(s) = &mut state.obs {
            for (id, lines) in a.as_object().ok_or("INVALID_ARGUMENT")? {
                if let Some(v) = s.latest.get_mut(id) {
                    v["lines"] = lines.clone();
                    if let Some(tx) = s.channels.get(id) {
                        let _ = tx.send(v.clone());
                    }
                }
            }
        }
        return Ok(Value::Null);
    }
    let action = a["action"].as_str().unwrap_or("");
    if ch == "share:publish" || ch == "share:clock" {
        if let Some(s) = &mut state.lan {
            let mut value = a.clone();
            if a["paused"].is_boolean() {
                s.latest.insert("lan".into(), a.clone());
            } else {
                if s.latest["lan"]["paused"] == true || a["session"] != s.config["session"] {
                    return Ok(Value::Null);
                }
                if let Some(map) = value.as_object_mut() {
                    map.remove("session");
                }
                if value["translations"].is_object() {
                    let selected = |code: &str| {
                        s.config["languages"]
                            .as_array()
                            .is_some_and(|langs| langs.iter().any(|l| l == code))
                    };
                    if !selected("source") {
                        value["source"] = json!("");
                        if let Some(fields) = value.as_object_mut() {
                            fields.remove("sourceLanguage");
                        }
                    }
                    if let Some(map) = value["translations"].as_object_mut() {
                        map.retain(|key, _| selected(key));
                    }
                }
            }
            if let Some(tx) = s.channels.get("lan") {
                let _ = tx.send(value);
            }
        }
        return Ok(Value::Null);
    }
    let mut result = json!({"connections":0,"languages":[]});
    match action {
        "start" => {
            if state.lan.is_some() {
                return Err("SHARE_UNAVAILABLE".into());
            }
            let net = networks()
                .into_iter()
                .find(|n| a["address"] == n.ip.to_string())
                .ok_or("SHARE_UNAVAILABLE")?;
            let mut server = start(app, Some(net), 0).await?;
            server.config = a.clone();
            if let Some(minutes @ (30 | 60)) = a["minutes"].as_i64() {
                server.config["expires"] = json!(now() + minutes * 60000)
            }
            server
                .routes
                .insert(URL_SAFE_NO_PAD.encode(random(24)?), "lan".into());
            server.latest.insert("lan".into(), json!({"paused":false}));
            let address = server.address;
            state.lan = Some(server);
            changed(app);
            let app = app.clone();
            tokio::spawn(async move {
                loop {
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    let mut output = OUTPUT.lock().await;
                    let Some(server) = &output.lan else { break };
                    if server.address != address {
                        break;
                    }
                    if server.config["expires"]
                        .as_i64()
                        .is_some_and(|v| v <= now())
                        || server
                            .network
                            .as_ref()
                            .is_none_or(|n| !networks().contains(n))
                    {
                        output.lan = None;
                        changed(&app);
                        break;
                    }
                    if let Some(tx) = server.channels.get("lan") {
                        let _ = tx.send(server.latest["lan"].clone());
                    }
                }
            });
        }
        "rotate" => {
            if let Some(server) = &mut state.lan {
                server.channels.clear();
                server.routes.clear();
                server
                    .routes
                    .insert(URL_SAFE_NO_PAD.encode(random(24)?), "lan".into());
                changed(app)
            }
        }
        "stop" => {
            if let Some(server) = state.lan.take() {
                if let Some(tx) = server.channels.get("lan") {
                    let _ = tx.send(json!({"end":true}));
                }
                changed(app)
            }
        }
        "options" => {
            result["networks"] = json!(networks()
                .iter()
                .map(|n| json!({"address":n.ip.to_string(),"name":n.name}))
                .collect::<Vec<_>>())
        }
        "status" => (),
        _ => return Err("INVALID_ARGUMENT".into()),
    }
    if let Some(s) = &state.lan {
        result["url"] = json!(format!(
            "http://{}/{}",
            s.address,
            s.routes.keys().next().unwrap()
        ));
        result["connections"] = json!(s.channels.get("lan").map_or(0, |tx| tx.receiver_count()));
        for key in ["title", "languages", "expires"] {
            if !s.config[key].is_null() {
                result[key] = s.config[key].clone()
            }
        }
    }
    Ok(result)
}
