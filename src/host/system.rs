use crate::{engine, read_json, Desktop, Reply};
use serde_json::{json, Value};
use std::{io::Write, path::PathBuf, sync::LazyLock};
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

static LOG: LazyLock<String> = LazyLock::new(|| format!("{}.jsonl", uuid::Uuid::new_v4()));
pub fn log_path(app: &AppHandle) -> PathBuf {
    app.state::<Desktop>().root.join("logs").join(&*LOG)
}
pub fn log(app: &AppHandle, event: &str, data: Value) {
    let path = log_path(app);
    let _ = std::fs::create_dir_all(path.parent().unwrap());
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
    {
        let _ = writeln!(
            f,
            "{}",
            json!({"at":chrono::Utc::now().to_rfc3339(),"layer":"desktop","event":event,"data":data})
        );
    }
}

#[cfg(windows)]
async fn cable(app: &AppHandle, ch: &str) -> Reply {
    static BUSY: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _guard = BUSY.lock().await;
    let install = ch == "app:install-virtual-cable";
    if !install && ch != "app:get-virtual-cable-driver-version" {
        return Err("INVALID_ARGUMENT".into());
    }
    let script = if install {
        include_str!("../../scripts/virtual-cable-install.ps1")
    } else {
        include_str!("../../scripts/virtual-cable-version.ps1")
    };
    let path = PathBuf::from(std::env::var_os("SystemRoot").ok_or("missingSystemRoot")?)
        .join("System32/WindowsPowerShell/v1.0/powershell.exe");
    let temp = tempfile::tempdir().map_err(|e| e.to_string())?;
    if install {
        if let Some((source, audio)) = crate::runtimes::bundled_audio(app) {
            crate::runtimes::verify_bundled_audio(&source, &audio).await?;
            tokio::fs::copy(source, temp.path().join("VBCABLE.zip"))
                .await.map_err(|_| "virtualCableInstallFailed")?;
        } else {
        crate::runtimes::download_component(
            app,
            "https://download.vb-audio.com/Download_CABLE/VBCABLE_Driver_Pack46.zip",
            &temp.path().join("VBCABLE.zip"),
            &json!({"name":"VBCABLE.zip","bytes":1324680,
                "sha256":"bc44e8974191a5a2427d6c979e2dab08dbb09925f3f435dfa2f0ba3e45b6eb90"}),
            |_, _| {},
        )
        .await
        .map_err(|_| "virtualCableInstallFailed")?;
        }
    }
    let mut cmd = tokio::process::Command::new(path);
    cmd.args(["-NoProfile", "-NonInteractive", "-Command", script])
        .creation_flags(0x08000000)
        .env("NOLA_CABLE_SETUP_DIR", temp.path())
        .kill_on_drop(true);
    let result = if install {
        cmd.output().await
    } else {
        match tokio::time::timeout(std::time::Duration::from_secs(15), cmd.output()).await {
            Ok(r) => r,
            Err(_) => return Ok(Value::Null),
        }
    };
    let result = result.map_err(|e| e.to_string())?;
    if !result.status.success() {
        return if install {
            Err("virtualCableInstallFailed".into())
        } else {
            Ok(Value::Null)
        };
    }
    let output = String::from_utf8_lossy(&result.stdout);
    if install {
        return Ok(json!(if output.trim() == "cancelled" {
            "cancelled"
        } else {
            "closed"
        }));
    }
    let v = output.trim();
    Ok(
        if (2..=4).contains(&v.split('.').count())
            && v.split('.').all(|part| part.parse::<u32>().is_ok())
        {
            json!(v)
        } else {
            Value::Null
        },
    )
}

#[cfg(target_os = "linux")]
async fn cable(ch: &str) -> Reply {
    static OWNED: tokio::sync::Mutex<Vec<(String, String)>> =
        tokio::sync::Mutex::const_new(Vec::new());
    let mut owned = OWNED.lock().await;
    async fn pulse(args: &[&str]) -> Result<String, String> {
        let mut command = tokio::process::Command::new("pactl");
        command.args(args).kill_on_drop(true);
        let result = tokio::time::timeout(std::time::Duration::from_secs(15), command.output())
            .await
            .map_err(|_| "virtualCableInstallFailed")?
            .map_err(|e| e.to_string())?;
        if !result.status.success() {
            return Err("virtualCableInstallFailed".into());
        }
        Ok(String::from_utf8_lossy(&result.stdout).trim().to_owned())
    }
    if ch == "app:remove-virtual-cable" {
        if owned.is_empty() {
            return Ok(Value::Null);
        }
        let modules = pulse(&["list", "short", "modules"]).await?;
        while let Some((id, arg)) = owned.last() {
            if modules.lines().any(|line| {
                line.split('\t').next() == Some(id.as_str()) && line.contains(arg.as_str())
            }) {
                pulse(&["unload-module", id]).await?;
            }
            owned.pop();
        }
        return Ok(Value::Null);
    }
    for (kind, module, option, props) in [
        (
            "sinks",
            "module-null-sink",
            "sink_name=nola_virtual_output",
            vec!["sink_properties=device.description=Nola_Virtual_Output"],
        ),
        (
            "sources",
            "module-remap-source",
            "source_name=nola_virtual_microphone",
            vec![
                "master=nola_virtual_output.monitor",
                "source_properties=device.description=Nola_Virtual_Microphone",
            ],
        ),
    ] {
        if pulse(&["list", "short", kind])
            .await?
            .lines()
            .any(|line| line.split('\t').nth(1) == option.split('=').nth(1))
        {
            continue;
        }
        let mut args = vec!["load-module", module, option];
        args.extend(props);
        let id = pulse(&args).await?;
        id.parse::<u32>().map_err(|_| "invalidModule")?;
        owned.push((id, option.to_owned()));
    }
    Ok(json!("closed"))
}
pub async fn handle(app: &AppHandle, ch: &str, args: &[Value]) -> Reply {
    let arg = args.first().unwrap_or(&Value::Null);
    if ch.contains("virtual-cable") {
        #[cfg(windows)]
        return cable(app, ch).await;
        #[cfg(target_os = "linux")]
        return cable(ch).await;
        #[cfg(target_os = "macos")]
        {
            if ch != "app:install-virtual-cable" {
                return Ok(Value::Null);
            }
            if let Some((package, audio)) = crate::runtimes::bundled_audio(app) {
                crate::runtimes::verify_bundled_audio(&package, &audio).await?;
                let status = tokio::process::Command::new("/usr/bin/open")
                    .args(["-W", "-n", "-a", "Installer"])
                    .arg(package)
                    .status().await.map_err(|_| "virtualCableInstallFailed")?;
                return if status.success() { Ok(json!("closed")) } else { Err("virtualCableInstallFailed".into()) };
            }
            app.opener()
                .open_url("https://existential.audio/blackhole/", None::<&str>)
                .map_err(|e| e.to_string())?;
            return Ok(json!("cancelled"));
        }
    }
    if ch == "diagnostics:ui-activity" {
        if arg["type"] == "navigation" {
            let route = arg["route"]
                .as_str()
                .unwrap_or("")
                .split('?')
                .next()
                .unwrap_or("");
            if route.len() < 80 {
                log(app, "navigation", json!({"route":route}))
            }
        }
        return Ok(Value::Null);
    }
    let path = log_path(app);
    if ch == "diagnostics:open-logs" {
        app.opener()
            .reveal_item_in_dir(&path)
            .map_err(|e| e.to_string())?;
        return Ok(Value::Null);
    }
    let ctx = app.state::<Desktop>();
    let status = read_json(&ctx.storage.join("models/.runtime/engine-status.json"));
    let asr = &status["recognition"];
    let mt = &status["hymt2"];
    let mut report = json!({"App version":app.package_info().version.to_string(),"Tauri":tauri::VERSION,"OS":std::env::consts::OS,
        "Engine status":engine::handle(app,"engine:get-state",&[]).await?,
        "Speech recognition":if asr["loaded"]==true{format!("{} ({})",asr["modelId"].as_str().unwrap_or(""),asr["runtime"].as_str().unwrap_or(""))}else{"not running".into()},
        "Local translation":if mt["ready"]==true{format!("Hy-MT2 · llama.cpp ({})",mt["device"].as_str().unwrap_or(""))}else{"not running".into()},
        "Data directory":ctx.root,"Session log":path});
    if ch == "diagnostics:copy" {
        report["launchId"] = json!(path.file_stem().unwrap().to_string_lossy());
        report["logPath"] = json!(path);
        for key in ["supportCode", "correlationId"] {
            if arg[key].is_string() {
                report[key] = arg[key].clone()
            }
        }
        arboard::Clipboard::new()
            .and_then(|mut clipboard| clipboard.set_text(format!("{report:#}")))
            .map_err(|e| e.to_string())?;
        return Ok(Value::Null);
    }
    Ok(report)
}
