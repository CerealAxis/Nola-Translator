use crate::Reply;
use serde_json::{json, Value};
use std::path::Path;

#[cfg(windows)]
use std::{
    path::PathBuf,
    process::Stdio,
    time::{Duration, Instant},
};
#[cfg(windows)]
use tokio::{io::AsyncReadExt, process::Command, sync::Mutex, time::timeout};

const BACKEND: &str = "OpenAI Codex native Windows sandbox";
fn unavailable(code: &str, reason: &str) -> Value {
    json!({"available":false,"backend":BACKEND,"reasonCode":code,"reason":reason})
}

#[cfg(windows)]
fn executable() -> Option<PathBuf> {
    let configured = std::env::var_os("NOLA_CODEX_SANDBOX_CLI").map(PathBuf::from);
    let installed = std::env::var_os("LOCALAPPDATA")
        .map(|dir| PathBuf::from(dir).join("Programs/OpenAI/Codex/bin/codex.exe"));
    [configured, installed]
        .into_iter()
        .flatten()
        .filter_map(|path| path.canonicalize().ok())
        .find(|path| path.is_file() && path.with_file_name("codex-code-mode-host.exe").is_file())
}

#[cfg(windows)]
struct ProcessTree(Option<u32>);

#[cfg(windows)]
impl Drop for ProcessTree {
    fn drop(&mut self) {
        use std::os::windows::process::CommandExt;
        if let Some(pid) = self.0 {
            let root = std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into());
            let _ = std::process::Command::new(PathBuf::from(root).join("System32/taskkill.exe"))
                .args(["/PID", &pid.to_string(), "/T", "/F"])
                .creation_flags(0x08000000)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }
    }
}

#[cfg(windows)]
async fn execute(cli: &Path, dir: &Path, command: &str, seconds: u64) -> Reply {
    const MAX: u64 = 1024 * 1024;
    let mut child = Command::new(cli)
        .arg("-C")
        .arg(dir)
        .args([
            "sandbox",
            "--include-managed-config",
            "--permission-profile",
            ":workspace",
            "--",
            "cmd.exe",
            "/d",
            "/s",
            "/c",
            command,
        ])
        .current_dir(dir)
        .creation_flags(0x08000000)
        .kill_on_drop(true)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let mut stop = ProcessTree(child.id());
    let mut out = child.stdout.take().ok_or("sandboxOutput")?.take(MAX + 1);
    let mut err = child.stderr.take().ok_or("sandboxOutput")?.take(MAX + 1);
    let mut stdout = vec![];
    let mut stderr = vec![];
    let (status, _, _) = timeout(Duration::from_secs(seconds), async {
        tokio::try_join!(
            child.wait(),
            out.read_to_end(&mut stdout),
            err.read_to_end(&mut stderr)
        )
    })
    .await
    .map_err(|_| "Sandbox command timed out")?
    .map_err(|e| e.to_string())?;
    stop.0 = None;
    if stdout.len() as u64 > MAX || stderr.len() as u64 > MAX {
        return Err("Sandbox output too large".into());
    }
    if !stdout.is_empty() && !stderr.is_empty() {
        stdout.push(b'\n');
    }
    stdout.extend(stderr);
    let output = String::from_utf8_lossy(&stdout[stdout.len().saturating_sub(MAX as usize)..]);
    Ok(json!({"exitCode":status.code().unwrap_or(1),"output":output}))
}

#[cfg(windows)]
pub async fn status() -> Value {
    static CACHE: Mutex<Option<(Instant, Value)>> = Mutex::const_new(None);
    let mut cache = CACHE.lock().await;
    if let Some((time, value)) = cache.as_ref() {
        if time.elapsed().as_secs() < 15 {
            return value.clone();
        }
    }
    let value = match (executable(), std::env::current_dir()) {
        (None, _) => unavailable(
            "notInstalled",
            "OpenAI Codex CLI or its Windows sandbox host was not found",
        ),
        (_, Err(e)) => unavailable("projectInvalid", &e.to_string()),
        (Some(cli), Ok(dir)) => {
            match execute(&cli, &dir, "echo NOLA_CODEX_SANDBOX_READY", 8).await {
                Ok(value)
                    if value["exitCode"] == 0
                        && value["output"]
                            .as_str()
                            .is_some_and(|s| s.contains("NOLA_CODEX_SANDBOX_READY")) =>
                {
                    json!({"available":true,"backend":BACKEND})
                }
                _ => unavailable(
                    "probeFailed",
                    "The Codex Windows sandbox probe did not complete successfully",
                ),
            }
        }
    };
    *cache = Some((Instant::now(), value.clone()));
    value
}

#[cfg(not(windows))]
pub async fn status() -> Value {
    unavailable(
        "unsupported",
        "The native Codex Windows sandbox is only available on Windows",
    )
}

pub async fn run(project: &Path, command: &str) -> Reply {
    if status().await["available"] != true {
        return Err("Sandbox unavailable".into());
    }
    #[cfg(windows)]
    {
        let cli = executable().ok_or("Sandbox unavailable")?;
        if !project.is_dir() {
            return Err("Invalid project".into());
        }
        execute(&cli, project, command, 120).await
    }
    #[cfg(not(windows))]
    {
        let _ = (project, command);
        Err("Sandbox unavailable".into())
    }
}
