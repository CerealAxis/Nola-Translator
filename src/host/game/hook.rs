//! Adapter for Nola's bundled subtitle helper protocol.
use super::*;
use std::{process::Stdio, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdin},
    sync::Mutex,
};

struct Session {
    id: String,
    child: Child,
    input: ChildStdin,
}
static ACTIVE: Mutex<Option<Session>> = Mutex::const_new(None);
const UNAVAILABLE: &str = "hookUnavailable";
fn version(root: &Path) -> Result<u64, String> {
    if !cfg!(windows) {
        return Err(UNAVAILABLE.into());
    }
    let raw = fs::read_to_string(root.join("manifest.json")).map_err(err)?;
    let manifest: Value = serde_json::from_str(raw.trim_start_matches('\u{feff}')).map_err(err)?;
    let version = manifest["protocolVersion"]
        .as_u64()
        .filter(|v| matches!(v, 3 | 4))
        .ok_or(UNAVAILABLE)?;
    if manifest["revision"] != "31b502ebf34c35d27276a3d5aaf58ca7b45f0f3b" {
        return Err(UNAVAILABLE.into());
    }
    for name in [
        "nola-game-hook64.exe",
        "nola-game-hook32.exe",
        "LunaHost64.dll",
        "LunaHost32.dll",
        "LunaHook64.dll",
        "LunaHook32.dll",
    ] {
        let file = manifest["files"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|item| item["name"] == name)
            .ok_or(UNAVAILABLE)?;
        if file["sha256"] != digest(&root.join(name))? {
            return Err(UNAVAILABLE.into());
        }
    }
    Ok(version)
}
fn helper(root: &Path, arch: &str) -> Command {
    let mut cmd = Command::new(root.join(if arch == "x64" {
        "nola-game-hook64.exe"
    } else {
        "nola-game-hook32.exe"
    }));
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    cmd.current_dir(root).kill_on_drop(true);
    cmd
}
pub(super) async fn stop() {
    let mut slot = ACTIVE.lock().await;
    if let Some(mut session) = slot.take() {
        let _ = session.input.write_all(b"stop\n").await;
        drop(session.input);
        let _ = tokio::time::timeout(Duration::from_secs(3), session.child.wait()).await;
    }
}
async fn connect(app: &AppHandle, root: &Path, options: &Value) -> Reply {
    let id = options["sessionId"]
        .as_str()
        .filter(|s| Uuid::parse_str(s).is_ok())
        .ok_or("staleSession")?
        .to_string();
    let source = options["sourceId"].as_str().ok_or("targetUnavailable")?;
    let window = screen::target_window(source)?;
    let handle = window.id().map_err(err)?.to_string();
    let pid = window.pid().map_err(err)?;
    let version = version(root)?;
    let probe = tokio::time::timeout(
        Duration::from_secs(6),
        helper(root, "x64").args(["--probe", &handle]).output(),
    )
    .await
    .map_err(|_| UNAVAILABLE)?
    .map_err(err)?;
    let target: Value = serde_json::from_slice(&probe.stdout).map_err(|_| "hookProtocolError")?;
    if target["type"] == "error" {
        return Err(target["code"].as_str().unwrap_or(UNAVAILABLE).into());
    }
    if target["type"] != "target" || target["pid"] != pid {
        return Err("targetChanged".into());
    }
    let started = target["started"]
        .as_str()
        .filter(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_digit()))
        .ok_or("targetChanged")?;
    if let Some(expected) = options["executable"].as_str() {
        if target["executable"]
            .as_str()
            .is_none_or(|s| !s.eq_ignore_ascii_case(expected))
        {
            return Err("targetMismatch".into());
        }
    }
    let arch = target["architecture"]
        .as_str()
        .filter(|s| matches!(*s, "x64" | "x86"))
        .ok_or("invalidExecutable")?;
    let mut cmd = helper(root, arch);
    cmd.args(["--attach", &handle, &pid.to_string(), started]);
    if let Some(page) = options["hookCodePage"].as_str().filter(|s| *s != "auto") {
        if version < 4 {
            return Err("unsupportedHookCodePage".into());
        }
        cmd.arg(match page {
            "shift_jis" => "932",
            "gbk" => "936",
            "big5" => "950",
            "utf-8" => "65001",
            _ => return Err("unsupportedHookCodePage".into()),
        });
    }
    let mut slot = ACTIVE.lock().await;
    if slot.is_some() {
        return Err("sessionAlreadyRunning".into());
    }
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(err)?;
    let input = child.stdin.take().ok_or(UNAVAILABLE)?;
    let mut lines = BufReader::new(child.stdout.take().ok_or(UNAVAILABLE)?).lines();
    // The native host reports built-in text threads before it can accept commands.
    tokio::time::timeout(Duration::from_secs(15), async {
        while let Some(line) = lines.next_line().await.map_err(err)? {
            if line.len() > 256 * 1024 {
                return Err("hookProtocolError".to_owned());
            }
            let event: Value = serde_json::from_str(&line).map_err(err)?;
            match event["type"].as_str() {
                Some("ready") => return Ok(()),
                Some("disconnected") => return Err("hookExited".into()),
                Some("error") => return Err(event["code"].as_str().unwrap_or(UNAVAILABLE).into()),
                _ => app
                    .emit_to(
                        "main",
                        "game:subtitle",
                        json!({"sessionId":id,"event":event}),
                    )
                    .map_err(err)?,
            }
        }
        Err("hookExited".into())
    })
    .await
    .map_err(|_| UNAVAILABLE)??;
    *slot = Some(Session {
        id: id.clone(),
        child,
        input,
    });
    let app = app.clone();
    tokio::spawn(async move {
        while let Ok(Some(line)) = lines.next_line().await {
            if line.len() > 256 * 1024 {
                break;
            }
            if let Ok(event) = serde_json::from_str::<Value>(&line) {
                let _ = app.emit_to(
                    "main",
                    "game:subtitle",
                    json!({"sessionId":id,"event":event}),
                );
            }
        }
        let mut slot = ACTIVE.lock().await;
        if slot.as_ref().is_some_and(|s| s.id == id) {
            *slot = None;
            let _ = app.emit_to(
                "main",
                "game:subtitle",
                json!({"sessionId":id,"event":{"type":"disconnected"}}),
            );
        }
    });
    Ok(target["executable"].clone())
}

fn hex(v: &str) -> String {
    v.as_bytes().iter().map(|b| format!("{b:02x}")).collect()
}
fn line(a: &Value) -> Result<String, String> {
    let text = a["text"].as_str().unwrap_or_default();
    if text.contains('\0') {
        return Err("invalidText".into());
    }
    match a["action"].as_str() {
        Some("searchHook") if !text.trim().is_empty() && text.chars().count() <= 128 => {
            let seconds = a["seconds"]
                .as_u64()
                .filter(|n| (1..=120).contains(n))
                .ok_or("invalidCommand")?;
            Ok(format!("search\t{seconds}\t{}\n", hex(text)))
        }
        Some("cancelSearch") => Ok("cancelSearch\n".into()),
        Some("reply") if text.chars().count() < 1000 => {
            let token = a["token"]
                .as_str()
                .filter(|t| t.len() <= 20 && t.parse::<u64>().is_ok())
                .ok_or("invalidCommand")?;
            Ok(format!("reply\t{token}\t{}\n", hex(text)))
        }
        Some("embedHook") => {
            let id = a["id"]
                .as_str()
                .filter(|s| s.len() <= 160 && s.chars().all(|c| c == ':' || c.is_ascii_hexdigit()))
                .ok_or("threadUnavailable")?;
            let style = &a["style"];
            let mode = match style["mode"].as_str() {
                Some("bilingual") => 1,
                Some("original") => 3,
                _ => 0,
            };
            let charset = match style["charset"].as_str() {
                Some("shiftJis") => 128,
                Some("gbk") => 134,
                Some("big5") => 136,
                Some("hangul") => 129,
                _ => 0,
            };
            let scale = style["scale"].as_u64().unwrap_or(100).clamp(50, 200);
            let clear = u8::from(style["clear"] == true);
            let family = hex(style["family"]
                .as_str()
                .filter(|s| s.len() <= 360)
                .unwrap_or(""));
            let wait = a["wait"].as_u64().unwrap_or(500).min(3000);
            Ok(format!(
                "style\t{mode}\t{scale}\t{charset}\t{clear}\t{family}\nenable\t{wait}\t{id}\n"
            ))
        }
        Some("insertHook") => {
            let code = a["code"]
                .as_str()
                .unwrap_or_default()
                .trim()
                .trim_start_matches('/');
            let (op, address) = code.split_once('@').ok_or("invalidHook")?;
            if code.len() > 400
                || code.contains(['\r', '\n', '\t', '\0'])
                || !op.starts_with(['R', 'H', 'E', 'B', 'L'])
                || regex::Regex::new("[0-9a-fA-F]{8}").unwrap().is_match(op)
                || address.split(':').any(|v| v.len() >= 120)
                || (!address.ends_with(":JIT:UNITY")
                    && !regex::Regex::new("^[0-9a-fA-F]{1,16}(:|$)")
                        .unwrap()
                        .is_match(address))
            {
                return Err("invalidHook".into());
            }
            Ok(format!("hook\t{code}\n"))
        }
        _ => Err("invalidCommand".into()),
    }
}

pub(super) async fn handle(app: &AppHandle, ch: &str, a: &Value) -> Reply {
    match ch {
        // Availability is a platform capability. Validate the installed helper in connect().
        "game:helper-version" => Ok(json!(if cfg!(windows)
            && component::available(app, "game-hook/manifest.json")
        {
            4
        } else {
            0
        })),
        "game:helper-start" => connect(app, &bundle(app, "game-hook")?, a).await,
        "game:helper-stop" => {
            stop().await;
            Ok(Value::Null)
        }
        "game:helper-command" => {
            let mut slot = ACTIVE.lock().await;
            let session = slot
                .as_mut()
                .filter(|s| a["sessionId"] == s.id)
                .ok_or("staleSession")?;
            session
                .input
                .write_all(line(a)?.as_bytes())
                .await
                .map_err(err)?;
            Ok(Value::Null)
        }
        _ => Err("invalidCommand".into()),
    }
}
