use crate::{browser_integrations, read_json, settings, Desktop, Reply};
use ring::rand::{SecureRandom, SystemRandom};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::LazyLock,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};
use tokio::{
    io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader},
    sync::{mpsc, Mutex},
    task::JoinHandle,
};
use uuid::Uuid;

const CHROME: &str = "cgbjfdpkcoapeiefeflikdolennbdcbe";
const EDGE: &str = "lacemoffnafcfdjgjgphilmpfdljldgb";
const HOST: &str = "com.nola.captions";
const LIMIT: usize = 160 * 1024;
#[derive(Default)]
struct Listener {
    worker: Option<JoinHandle<()>>,
    token: String,
    pipe: String,
    clients: HashMap<String, (mpsc::Sender<Vec<u8>>, String)>,
    registered: bool,
    disabled: Vec<String>,
}
static SERVICE: LazyLock<Mutex<Listener>> = LazyLock::new(Default::default);
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn directory(app: &AppHandle) -> Result<PathBuf, String> {
    if cfg!(debug_assertions) && std::env::var_os("NOLA_DEV_DATA_ROOT").is_some() {
        return Ok(app.state::<Desktop>().root.join("test-browser"));
    }
    if cfg!(windows) {
        Ok(app
            .path()
            .local_data_dir()
            .map_err(err)?
            .join("Nola/Browser"))
    } else {
        Ok(app.path().home_dir().map_err(err)?.join(".nola/browser"))
    }
}
#[cfg(windows)]
async fn windows_command(name: &str, args: &[&str]) -> Result<String, String> {
    let system =
        PathBuf::from(std::env::var_os("SystemRoot").ok_or("Missing SystemRoot")?).join("System32");
    let response = tokio::process::Command::new(system.join(name))
        .args(args)
        .creation_flags(0x08000000)
        .output()
        .await
        .map_err(err)?;
    if !response.status.success() {
        return Err("browserConnectionUnavailable".into());
    }
    Ok(String::from_utf8_lossy(&response.stdout).into_owned())
}
async fn register(app: &AppHandle, dir: &Path) -> Result<(), String> {
    let exe = if cfg!(debug_assertions) {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .join("artifacts/browser-host")
    } else {
        app.path().resource_dir().map_err(err)?.join("browser")
    }
    .join(if cfg!(windows) {
        "NolaBrowserHost.exe"
    } else {
        "NolaBrowserHost"
    });
    if !exe.is_file() {
        return Err("browserConnectionUnavailable".into());
    }
    std::fs::create_dir_all(dir).map_err(err)?;
    let mut chrome = json!({"type":"stdio","name":HOST,"description":"Nola browser captions connection","path":exe});
    let mut firefox = chrome.clone();
    chrome["allowed_origins"] = json!([
        format!("chrome-extension://{CHROME}/"),
        format!("chrome-extension://{EDGE}/")
    ]);
    firefox["allowed_extensions"] = json!(["captions@nola-translator.app"]);
    let isolated = cfg!(debug_assertions) && std::env::var_os("NOLA_DEV_DATA_ROOT").is_some();
    #[cfg(windows)]
    {
        if !isolated {
            let user = windows_command("whoami.exe", &["/user", "/fo", "csv", "/nh"]).await?;
            let sid = regex::Regex::new("S-1-5-[0-9-]+")
                .unwrap()
                .find(&user)
                .ok_or("Missing user")?
                .as_str();
            windows_command(
                "icacls.exe",
                &[
                    dir.to_str().ok_or("Invalid directory")?,
                    "/inheritance:r",
                    "/grant:r",
                    &format!("*{sid}:(OI)(CI)F"),
                    "*S-1-5-18:(OI)(CI)F",
                ],
            )
            .await?;
        }
        for (file, data, browsers) in [
            (
                "native-host.json",
                chrome,
                vec!["Google\\Chrome", "Microsoft\\Edge", "Quark"],
            ),
            ("native-host-firefox.json", firefox, vec!["Mozilla"]),
        ] {
            let path = dir.join(file);
            crate::data::durable(&path, &data)?;
            if !isolated {
                for name in browsers {
                    let reg = format!("HKCU\\Software\\{name}\\NativeMessagingHosts\\{HOST}");
                    windows_command(
                        "reg.exe",
                        &[
                            "add",
                            &reg,
                            "/ve",
                            "/t",
                            "REG_SZ",
                            "/d",
                            path.to_str().ok_or("Invalid directory")?,
                            "/f",
                        ],
                    )
                    .await?;
                }
            }
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700)).map_err(err)?;
        if !isolated {
            let home = app.path().home_dir().map_err(err)?;
            let config = app.path().config_dir().map_err(err)?;
            let targets = if cfg!(target_os = "macos") {
                ["Google/Chrome", "Microsoft Edge", "Mozilla"]
                    .map(|name| {
                        home.join("Library/Application Support")
                            .join(name)
                            .join("NativeMessagingHosts")
                    })
                    .to_vec()
            } else {
                vec![
                    config.join("google-chrome/NativeMessagingHosts"),
                    config.join("microsoft-edge/NativeMessagingHosts"),
                    config.join("chromium/NativeMessagingHosts"),
                    home.join(".mozilla/native-messaging-hosts"),
                ]
            };
            for (index, path) in targets.iter().enumerate() {
                crate::data::durable(
                    &path.join(format!("{HOST}.json")),
                    if index == targets.len() - 1 {
                        &firefox
                    } else {
                        &chrome
                    },
                )?;
            }
        }
    }
    Ok(())
}

async fn read<R: AsyncRead + Unpin>(input: &mut BufReader<R>) -> Option<Value> {
    let mut frame = Vec::new();
    (&mut *input)
        .take(LIMIT as u64 + 1)
        .read_until(b'\n', &mut frame)
        .await
        .ok()?;
    if frame.pop() != Some(b'\n') {
        return None;
    }
    serde_json::from_slice(&frame).ok()
}
async fn client<S: AsyncRead + AsyncWrite + Unpin>(app: AppHandle, stream: S, token: String) {
    let (r, mut w) = tokio::io::split(stream);
    let mut reader = BufReader::new(r);
    let Ok(Some(auth)) = tokio::time::timeout(Duration::from_secs(5), read(&mut reader)).await
    else {
        return;
    };
    let Some(id @ (CHROME | EDGE)) = auth["extensionId"].as_str() else {
        return;
    };
    if auth["protocolVersion"] != 1 || auth["token"] != token {
        return;
    }
    let connection = Uuid::new_v4().to_string();
    let (tx, mut rx) = mpsc::channel(32);
    {
        let mut service = SERVICE.lock().await;
        if service.token != token || service.clients.len() >= 32 {
            return;
        }
        service
            .clients
            .insert(connection.clone(), (tx, String::new()));
    }
    let output = async {
        while let Some(frame) = rx.recv().await {
            if w.write_all(&frame).await.is_err() {
                break;
            }
        }
    };
    let input = async {
        let mut browser = None;
        while let Some(request) = read(&mut reader).await {
            if request["type"] == "hello" {
                let name = if id == EDGE {
                    "edge"
                } else {
                    request["browser"].as_str().unwrap_or("chrome")
                };
                if !matches!(name, "chrome" | "edge" | "firefox") {
                    break;
                }
                let mut service = SERVICE.lock().await;
                if service.disabled.iter().any(|v| v == name) {
                    break;
                }
                if let Some((_, target)) = service.clients.get_mut(&connection) {
                    *target = name.to_owned()
                }
                browser = Some(name.to_owned());
            }
            if browser.is_none() {
                break;
            }
            if app
                .emit_to(
                    "main",
                    "browser:request",
                    json!({"connection":connection,"browser":browser,"request":request}),
                )
                .is_err()
            {
                break;
            }
        }
    };
    tokio::select! {_=output=>(),_=input=>()}
    SERVICE.lock().await.clients.remove(&connection);
    let _ = app.emit_to("main", "browser:disconnect", connection);
}

async fn open(app: &AppHandle, service: &mut Listener, dir: &Path) -> Result<(), String> {
    let mut random = [0; 32];
    SystemRandom::new()
        .fill(&mut random)
        .map_err(|_| "randomUnavailable")?;
    let token = hex::encode(random);
    let app = app.clone();
    let secret = token.clone();
    #[cfg(windows)]
    let (pipe, worker) = {
        use tokio::net::windows::named_pipe::ServerOptions;
        let path = format!(
            "\\\\.\\pipe\\nola-browser-{}-{}",
            std::process::id(),
            Uuid::new_v4().simple()
        );
        let mut incoming = ServerOptions::new()
            .first_pipe_instance(true)
            .reject_remote_clients(true)
            .create(&path)
            .map_err(err)?;
        let pipe = path.clone();
        (
            path,
            tokio::spawn(async move {
                while incoming.connect().await.is_ok() {
                    let Ok(next) = ServerOptions::new()
                        .reject_remote_clients(true)
                        .create(&pipe)
                    else {
                        break;
                    };
                    tokio::spawn(client(app.clone(), incoming, secret.clone()));
                    incoming = next;
                }
            }),
        )
    };
    #[cfg(unix)]
    let (pipe, worker) = {
        let path = dir.join(format!("{}.sock", Uuid::new_v4().simple()));
        let socket = tokio::net::UnixListener::bind(&path).map_err(err)?;
        (
            path.to_string_lossy().to_string(),
            tokio::spawn(async move {
                while let Ok((stream, _)) = socket.accept().await {
                    tokio::spawn(client(app.clone(), stream, secret.clone()));
                }
            }),
        )
    };
    if let Err(e) = crate::data::durable(
        &dir.join("connection.json"),
        &json!({"pipe":pipe,"token":token,"extensionId":CHROME,"protocolVersion":1}),
    ) {
        worker.abort();
        return Err(e);
    }
    service.worker = Some(worker);
    service.token = token;
    service.pipe = pipe;
    Ok(())
}
fn close(service: &mut Listener, dir: &Path) {
    if let Some(worker) = service.worker.take() {
        worker.abort()
    }
    let file = dir.join("connection.json");
    if !service.token.is_empty() && read_json(&file)["token"] == service.token {
        let _ = std::fs::remove_file(file);
    }
    #[cfg(unix)]
    if !service.pipe.is_empty() {
        let _ = std::fs::remove_file(&service.pipe);
    }
    service.token.clear();
    service.clients.clear();
}
pub async fn shutdown(app: &AppHandle) {
    if let Ok(dir) = directory(app) {
        close(&mut *SERVICE.lock().await, &dir)
    }
}

pub async fn handle(app: &AppHandle, ch: &str, args: &[Value]) -> Reply {
    let a = args.first().and_then(Value::as_str).unwrap_or("");
    if ch == "browser:reply" || ch == "browser:drop" {
        let mut state = SERVICE.lock().await;
        if ch == "browser:drop" {
            state.clients.remove(a);
            return Ok(Value::Null);
        }
        let value = args.get(1).ok_or("invalidMessage")?;
        if let Some((tx, _)) = state.clients.get(a) {
            let mut frame = serde_json::to_vec(value).map_err(err)?;
            if frame.len() > LIMIT {
                frame=json!({"id":value["id"],"type":"error","code":"lineTooLarge","message":"lineTooLarge"}).to_string().into_bytes()
            }
            frame.push(b'\n');
            if tx.try_send(frame).is_err() {
                state.clients.remove(a);
            }
        }
        return Ok(Value::Null);
    }
    let enabled = args.get(1).and_then(Value::as_bool).unwrap_or(false);
    let browser = args.get(2).and_then(Value::as_str).unwrap_or("");
    let dir = directory(app)?;
    let rows = browser_integrations::handle(
        app,
        if a == "initialize" { "inspect" } else { a },
        browser,
        enabled,
    )
    .await?;
    let mut service = SERVICE.lock().await;
    service.disabled = rows
        .as_array()
        .into_iter()
        .flatten()
        .filter(|v| v["enabled"] == false)
        .filter_map(|v| v["browser"].as_str().map(String::from))
        .collect();
    if a == "browserEnable" && !enabled {
        service.clients.retain(|_, (_, name)| name != browser);
    }
    let target = if a == "enable" {
        enabled
    } else {
        settings(app)["browserConnection"]["enabled"] != false
    };
    if matches!(a, "initialize" | "repair" | "enable") {
        if target || a == "repair" {
            register(app, &dir).await?;
            service.registered = true;
        }
        if !target || a == "repair" {
            close(&mut service, &dir)
        }
        if target && service.worker.is_none() {
            open(app, &mut service, &dir).await?
        }
    }
    Ok(
        json!({"enabled":target,"registered":service.registered,"connections":service.clients.len(),"browsers":rows}),
    )
}
