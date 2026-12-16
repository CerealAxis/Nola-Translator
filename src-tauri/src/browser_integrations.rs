use crate::{Desktop, Reply};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::{collections::HashMap, sync::LazyLock, time::Duration};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::Mutex,
};
use tauri::{AppHandle, Manager};
use tokio::sync::{mpsc, oneshot};
use tokio_tungstenite::tungstenite::Message as Frame;

const CHROME_EXTENSION: &str = "cgbjfdpkcoapeiefeflikdolennbdcbe";
const EDGE_EXTENSION: &str = "lacemoffnafcfdjgjgphilmpfdljldgb";
const BROWSERS: [&str; 3] = ["chrome", "edge", "firefox"];
static SNAPSHOT: Mutex<Option<Value>> = Mutex::new(None);

fn message(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn executable(browser: &str, local: &Path) -> Option<PathBuf> {
    let candidates = if cfg!(windows) {
        let mut roots = vec![
            std::env::var_os("PROGRAMFILES")
                .map(PathBuf::from)
                .unwrap_or_else(|| "C:/Program Files".into()),
            std::env::var_os("PROGRAMFILES(X86)")
                .map(PathBuf::from)
                .unwrap_or_else(|| "C:/Program Files (x86)".into()),
            local.to_path_buf(),
        ];
        if browser == "edge" {
            roots.swap(0, 1);
        }
        let bin = match browser {
            "chrome" => "Google/Chrome/Application/chrome.exe",
            "edge" => "Microsoft/Edge/Application/msedge.exe",
            _ => "Mozilla Firefox/firefox.exe",
        };
        roots
            .into_iter()
            .map(|root| root.join(bin))
            .collect::<Vec<_>>()
    } else if cfg!(target_os = "macos") {
        vec![PathBuf::from(match browser {
            "chrome" => "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "edge" => "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            _ => "/Applications/Firefox.app/Contents/MacOS/firefox",
        })]
    } else {
        match browser {
            "chrome" => vec![
                "/usr/bin/google-chrome",
                "/usr/bin/chromium",
                "/usr/bin/chromium-browser",
            ],
            "edge" => vec!["/usr/bin/microsoft-edge", "/usr/bin/microsoft-edge-stable"],
            _ => vec!["/usr/bin/firefox", "/snap/bin/firefox"],
        }
        .into_iter()
        .map(PathBuf::from)
        .collect()
    };
    candidates.into_iter().find(|path| path.is_file())
}

fn extension(root: &Path, id: &str) -> Value {
    let entries = match fs::read_dir(root) {
        Ok(value) => value,
        Err(e) => {
            return json!({"extensionStatus":if e.kind()==std::io::ErrorKind::NotFound{"notInstalled"}else{"unknown"}})
        }
    };
    let mut disabled = false;
    let mut unknown = false;
    for profile in entries.flatten() {
        let name = profile.file_name();
        let name = name.to_string_lossy();
        if !(name == "Default"
            || name
                .strip_prefix("Profile ")
                .is_some_and(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())))
            || !profile.file_type().is_ok_and(|v| v.is_dir())
        {
            continue;
        }
        for file in ["Secure Preferences", "Preferences"] {
            let path = profile.path().join(file);
            if !path.is_file() {
                continue;
            }
            let preferences = crate::read_json(&path);
            if !preferences.is_object() {
                unknown = true;
                continue;
            }
            let entry = &preferences["extensions"]["settings"][id];
            if !entry.is_object() {
                continue;
            }
            if entry["state"] == 2 {
                break;
            }
            let reasons = match entry.get("disable_reasons") {
                None => Some(false),
                Some(Value::Array(values)) if values.iter().all(Value::is_u64) => {
                    Some(values.iter().any(|v| v.as_u64().is_some_and(|n| n > 0)))
                }
                Some(value) => value.as_u64().map(|n| n > 0),
            };
            let path = entry["path"].as_str().filter(|s| !s.is_empty());
            let recorded = path.is_some() && entry["location"].is_number();
            if reasons.is_none() {
                unknown = true;
            } else if entry["state"] == 0 || reasons == Some(true) {
                disabled = true;
            } else if entry["state"] == 1 || (entry.get("state").is_none() && recorded) {
                let mut result = json!({"extensionStatus":"installed"});
                let manifest = if entry["manifest"].is_object() {
                    entry["manifest"].clone()
                } else if let Some(path) = path {
                    crate::read_json(
                        &profile
                            .path()
                            .join("Extensions")
                            .join(path)
                            .join("manifest.json"),
                    )
                } else {
                    Value::Null
                };
                if manifest["version"].is_string() {
                    result["extensionVersion"] = manifest["version"].clone();
                }
                return result;
            } else {
                unknown = true;
            }
            break;
        }
    }
    json!({"extensionStatus":if disabled{"disabled"}else if unknown{"unknown"}else{"notInstalled"}})
}

fn inspect(app: &AppHandle, action: &str, browser: &str, enabled: bool) -> Reply {
    let mut snapshot = SNAPSHOT.lock().map_err(message)?;
    if matches!(action, "status" | "enable" | "repair") {
        if let Some(rows) = snapshot.as_ref() {
            return Ok(rows.clone());
        }
    }
    if matches!(action, "manage" | "browserEnable") && !BROWSERS.contains(&browser) {
        return Err("invalidConfiguration".into());
    }
    let dir = if cfg!(debug_assertions) {
        app.state::<Desktop>().root.clone()
    } else {
        app.path()
            .config_dir()
            .map_err(message)?
            .join("Nola Translator")
    };
    let saved = dir.join("browser-integrations.json");
    let mut switches = crate::read_json(&saved);
    if !switches.is_object() {
        switches = json!({});
    }
    if action == "browserEnable" {
        switches[browser] = json!(enabled);
        fs::create_dir_all(&dir).map_err(message)?;
        let mut file = tempfile::NamedTempFile::new_in(&dir).map_err(message)?;
        file.write_all(&serde_json::to_vec(&switches).map_err(message)?)
            .map_err(message)?;
        file.as_file().sync_all().map_err(message)?;
        file.persist(saved).map_err(message)?;
    }
    let isolated = cfg!(debug_assertions) && std::env::var_os("NOLA_DEV_DATA_ROOT").is_some();
    let (local, config) = if isolated {
        (
            dir.join("test-browser/local"),
            dir.join("test-browser/config"),
        )
    } else {
        (
            app.path().local_data_dir().map_err(message)?,
            app.path().config_dir().map_err(message)?,
        )
    };
    let mut rows = vec![];
    for key in BROWSERS {
        let binary = if isolated {
            None
        } else {
            executable(key, &local)
        };
        let mut extension_id = CHROME_EXTENSION;
        let mut row = if key == "firefox" {
            json!({"extensionStatus":"unknown"})
        } else {
            let root = if cfg!(windows) {
                local.join(if key == "chrome" {
                    "Google/Chrome/User Data"
                } else {
                    "Microsoft/Edge/User Data"
                })
            } else if cfg!(target_os = "macos") {
                config.join(if key == "chrome" {
                    "Google/Chrome"
                } else {
                    "Microsoft Edge"
                })
            } else {
                config.join(if key == "edge" {
                    "microsoft-edge"
                } else if binary
                    .as_ref()
                    .is_some_and(|p| p.to_string_lossy().contains("chromium"))
                {
                    "chromium"
                } else {
                    "google-chrome"
                })
            };
            let side = extension(&root, CHROME_EXTENSION);
            if key == "edge" {
                let store = extension(&root, EDGE_EXTENSION);
                if store["extensionStatus"] == "installed"
                    || (store["extensionStatus"] == "disabled"
                        && side["extensionStatus"] != "installed")
                {
                    extension_id = EDGE_EXTENSION;
                    store
                } else {
                    side
                }
            } else {
                side
            }
        };
        row["browser"] = json!(key);
        row["enabled"] = json!(switches[key] != false);
        row["connected"] = json!(false);
        row["available"] = json!(binary.is_some());
        rows.push(row);
        if action == "manage" && browser == key {
            let target = if key == "firefox" {
                "about:addons".into()
            } else {
                format!("{key}://extensions/?id={extension_id}")
            };
            let mut process = Command::new(binary.ok_or("browserNotFound")?);
            let mut child = process
                .args(["--new-window", &target])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .map_err(message)?;
            std::thread::spawn(move || {
                let _ = child.wait();
            });
        }
    }
    let value = Value::Array(rows);
    *snapshot = Some(value.clone());
    Ok(value)
}

pub async fn handle(app: &AppHandle, action: &str, browser: &str, enabled: bool) -> Reply {
    let (app, action, browser) = (app.clone(), action.to_owned(), browser.to_owned());
    tokio::task::spawn_blocking(move || inspect(&app, &action, &browser, enabled))
        .await
        .map_err(message)?
}

type Operation = (Value, oneshot::Sender<Reply>);
static STREAMS: LazyLock<Mutex<HashMap<String, mpsc::Sender<Operation>>>> =
    LazyLock::new(Default::default);

pub async fn asr(app: &AppHandle, args: &[Value]) -> Reply {
    let [connection, id, token, command, binding] = args else {
        return Err("invalidMessage".into());
    };
    let token = token
        .as_str()
        .filter(|s| uuid::Uuid::parse_str(s).is_ok())
        .ok_or("invalidMessage")?;
    let op = command["op"].as_str().ok_or("invalidMessage")?;
    if op == "session.stop" {
        STREAMS.lock().unwrap().remove(token);
        return Ok(Value::Null);
    }
    let sender = if op == "session.open" {
        let (tx, mut rx) = mpsc::channel::<Operation>(2);
        {
            let mut active = STREAMS.lock().unwrap();
            if active.len() >= 32 || active.contains_key(token) {
                return Err("resourceBusy".into());
            }
            active.insert(token.to_string(), tx.clone());
        }
        let (app, id, connection, key, model) = (
            app.clone(),
            id.clone(),
            connection.clone(),
            token.to_owned(),
            binding.as_str().unwrap_or_default().to_owned(),
        );
        tokio::spawn(async move {
            let Some((first, reply)) = rx.recv().await else {
                return;
            };
            let Ok(mut socket) = crate::gateway::open_asr(&app, &model).await else {
                STREAMS.lock().unwrap().remove(&key);
                let _ = reply.send(Err("realtimeBackendUnavailable".into()));
                return;
            };
            let mut pending = Some(("session.open".to_string(), reply));
            if socket
                .send(Frame::Text(first.to_string().into()))
                .await
                .is_ok()
            {
                loop {
                    tokio::select! {
                        msg=rx.recv()=>{
                            let Some((command,reply))=msg else {break};
                            if pending.is_some(){let _=reply.send(Err("resourceBusy".into()));continue;}
                            pending=Some((command["op"].as_str().unwrap_or_default().to_owned(),reply));
                            if socket.send(Frame::Text(command.to_string().into())).await.is_err(){break;}
                        }
                        incoming=socket.next()=>{
                            let Some(Ok(frame))=incoming else {break};
                            let Frame::Text(data)=frame else { if frame.is_close(){break;} continue; };
                            if data.len()>1024*1024{break;}
                            let Ok(mut value)=serde_json::from_str::<Value>(&data) else {break};
                            if value["event"].is_object(){
                                let message=json!({"type":"capabilityEvent","id":id,"event":{"type":"asr","data":value["event"].take()}});
                                if crate::browser::handle(&app,"browser:reply",&[connection.clone(),message]).await.is_err(){break;}
                            }else if let Some((expected,reply))=pending.take(){
                                if value["ack"]!=expected{
                                    let _=reply.send(Err(value["error"]["code"].as_str().unwrap_or("connectionLost").to_owned()));break;
                                }
                                let _=reply.send(Ok(Value::Null));
                                if expected=="session.finish"{break;}
                            }else{break;}
                        }
                    }
                }
            }
            STREAMS.lock().unwrap().remove(&key);
        });
        tx
    } else if matches!(op, "session.append" | "session.finish") {
        STREAMS
            .lock()
            .unwrap()
            .get(token)
            .cloned()
            .ok_or("sessionNotRunning")?
    } else {
        return Err("invalidMessage".into());
    };
    let (tx, rx) = oneshot::channel();
    sender
        .try_send((command.clone(), tx))
        .map_err(|_| "resourceBusy")?;
    drop(sender);
    match tokio::time::timeout(Duration::from_secs(90), rx).await {
        Ok(Ok(result)) => result,
        _ => {
            STREAMS.lock().unwrap().remove(token);
            Err("connectionLost".into())
        }
    }
}
