use crate::{settings, Desktop, Reply};
use serde_json::{json, Value};
use std::{
    sync::atomic::{AtomicU64, Ordering},
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_opener::OpenerExt;

static SIGNING_IN: AtomicU64 = AtomicU64::new(0);
static LOGIN_ID: AtomicU64 = AtomicU64::new(1);
const ACCOUNT: &str = "https://api.nolax.org/api/v1";
const FEEDBACK: &str = "https://community.nolax.org/api/portal/nola-feedback";

#[cfg(windows)]
mod vault {
    use super::*;
    use base64::{engine::general_purpose::STANDARD, Engine};
    use std::io::Write;
    use windows_sys::Win32::{Foundation::LocalFree, Security::Cryptography::*};
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

    pub fn protect(bytes: &[u8], encrypt: bool) -> Result<Vec<u8>, String> {
        let input = CRYPT_INTEGER_BLOB {
            cbData: bytes.len().try_into().map_err(|_| "INVALID_CREDENTIAL")?,
            pbData: bytes.as_ptr().cast_mut(),
        };
        let mut output = CRYPT_INTEGER_BLOB::default();
        let null = std::ptr::null_mut();
        // DPAPI allocates the returned buffer. Copy it before releasing the Windows allocation.
        unsafe {
            let ok = if encrypt {
                CryptProtectData(
                    &input,
                    std::ptr::null(),
                    std::ptr::null(),
                    null,
                    std::ptr::null(),
                    CRYPTPROTECT_UI_FORBIDDEN,
                    &mut output,
                )
            } else {
                CryptUnprotectData(
                    &input,
                    std::ptr::null_mut(),
                    std::ptr::null(),
                    null,
                    std::ptr::null(),
                    CRYPTPROTECT_UI_FORBIDDEN,
                    &mut output,
                )
            };
            if ok == 0 || output.pbData.is_null() {
                return Err("CREDENTIAL_ENCRYPTION_UNAVAILABLE".into());
            }
            let result = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
            LocalFree(output.pbData.cast());
            Ok(result)
        }
    }

    pub fn access(app: &AppHandle, key: &str, write: Option<&str>) -> Result<String, String> {
        let _guard = LOCK
            .lock()
            .map_err(|_| "CREDENTIAL_ENCRYPTION_UNAVAILABLE")?;
        let data = app.state::<Desktop>();
        let root = if key == "session" && !cfg!(debug_assertions) {
            app.path()
                .data_dir()
                .map_err(|e| e.to_string())?
                .join("Nola Translator")
        } else {
            data.root.clone()
        };
        std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
        let path = root.join(if key == "session" {
            "nola-account.json"
        } else if key.starts_with("plan:") {
            "chatgpt-plan.json"
        } else {
            "credentials.json"
        });
        let key = key.strip_prefix("plan:").unwrap_or(key);
        let mut data: std::collections::BTreeMap<String, String> = match std::fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| "CREDENTIAL_DECRYPT_FAILED")?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Default::default(),
            Err(e) => return Err(e.to_string()),
        };
        if let Some(value) = write {
            if key == "cloud" {
                data.remove("openai");
            }
            if value.is_empty() {
                data.remove(key);
            } else {
                data.insert(
                    key.to_owned(),
                    STANDARD.encode(protect(value.as_bytes(), true)?),
                );
            }
            let mut tmp = tempfile::NamedTempFile::new_in(root).map_err(|e| e.to_string())?;
            tmp.write_all(&serde_json::to_vec(&data).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())?;
            tmp.as_file().sync_all().map_err(|e| e.to_string())?;
            tmp.persist(path).map_err(|e| e.to_string())?;
            return Ok(String::new());
        }
        let Some(raw) = data.get(key).or_else(|| {
            if key == "cloud" {
                data.get("openai")
            } else {
                None
            }
        }) else {
            return Ok(String::new());
        };
        let bytes = STANDARD
            .decode(raw)
            .map_err(|_| "CREDENTIAL_DECRYPT_FAILED")?;
        String::from_utf8(protect(&bytes, false)?).map_err(|_| "CREDENTIAL_DECRYPT_FAILED".into())
    }
}

#[cfg(not(windows))]
mod vault {
    use super::*;
    pub fn access(app: &AppHandle, key: &str, write: Option<&str>) -> Result<String, String> {
        let name = format!("{}:{}", app.state::<Desktop>().root.display(), key);
        let entry =
            keyring::Entry::new("com.nola-translator.app", &name).map_err(|e| e.to_string())?;
        let result = match write {
            None => entry.get_password(),
            Some("") => entry.delete_credential().map(|_| String::new()),
            Some(value) => entry.set_password(value).map(|_| String::new()),
        };
        match result {
            Err(keyring::Error::NoEntry) => Ok(String::new()),
            other => other.map_err(|e| e.to_string()),
        }
    }
}

pub use vault::access;
#[cfg(windows)]
pub use vault::protect;
pub fn get(app: &AppHandle, key: &str) -> Result<String, String> {
    vault::access(app, key, None)
}
pub fn profile(app: &AppHandle, id: &str) -> Result<(Value, String), String> {
    let saved = settings(app);
    let mt = &saved["translation"];
    let id = if id.is_empty() {
        mt["customModelId"]
            .as_str()
            .filter(|v| !v.is_empty())
            .unwrap_or("legacy")
    } else {
        id
    };
    let selected = mt["customModels"]
        .as_array()
        .and_then(|list| list.iter().find(|m| m["id"] == id));
    let connection = saved["modelWorkspace"]["connections"]
        .as_array()
        .and_then(|items| {
            items.iter().find(|item| {
                (item["capability"] == "MT" && item["id"] == id)
                    || item["capability"] == "LLM"
                        && item["models"]
                            .as_array()
                            .is_some_and(|list| list.iter().any(|m| m["profileId"] == id))
            })
        });
    let slot = connection.and_then(|c| c["id"].as_str()).unwrap_or(id);
    let key = if slot == "legacy" {
        "cloud".into()
    } else {
        format!("cloud-model:{slot}")
    };
    if let Some(source) = connection.filter(|c| c["service"] == "deepl") {
        let model = &source["models"][0];
        if model["enabled"] != true {
            return Err("modelNotReady".into());
        }
        let token = get(app, &key)?;
        if token.is_empty() {
            return Err("CLOUD_MODEL_KEY_REQUIRED".into());
        }
        return Ok((
            json!({"endpoint": source["endpoint"], "model": model["id"], "apiService": "deepl"}),
            token,
        ));
    }
    if let Some(mut item) = selected.cloned() {
        if let Some(source) = connection {
            item["apiService"] = source["service"].clone();
            if matches!(
                source["protocol"].as_str(),
                Some("google-native" | "azure-openai")
            ) {
                item["apiFormat"] = source["protocol"].clone();
            }
            if source["protocol"] == "azure-openai" {
                item["apiVersion"] = source["workspace"].clone();
            }
            if let Some(llm) = source["models"]
                .as_array()
                .and_then(|models| models.iter().find(|m| m["profileId"] == id))
                .map(|model| &model["llm"])
                .filter(|llm| llm["reasoningLevelsDefault"] != true)
            {
                if let Some(level) = llm["reasoningLevels"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .map(str::trim)
                    .find(|level| {
                        crate::valid_id(level)
                            && level.len() <= 64
                            && level.as_bytes()[0].is_ascii_alphanumeric()
                            && !matches!(
                                level.to_ascii_lowercase().as_str(),
                                "none"
                                    | "disabled"
                                    | "off"
                                    | "auto"
                                    | "default"
                                    | "provider-default"
                            )
                    })
                {
                    item["reasoningEffort"] = json!(if matches!(
                        level.to_ascii_lowercase().as_str(),
                        "enabled" | "on"
                    ) {
                        "enabled"
                    } else {
                        level
                    });
                }
            }
        }
        return Ok((item, get(app, &key)?));
    }
    if id != "legacy" {
        return Err("invalidConfiguration".into());
    }
    Ok((
        json!({"endpoint":mt["cloudEndpoint"],"model":mt["cloudModel"],"apiFormat":mt["cloudApiFormat"]}),
        get(app, &key)?,
    ))
}

pub fn apply_credentials(app: &AppHandle, config: &mut Value) -> Result<(), String> {
    let saved = settings(app);
    if let Some(key) = match config["recognitionProvider"].as_str() {
        Some("aliyun") => Some("aliyun-asr"),
        Some("minimax") => Some("minimax-asr"),
        Some("deepseek") => Some("deepseek-asr"),
        _ => None,
    } {
        let token = get(app, key)?;
        if token.is_empty() {
            return Err("CLOUD_RECOGNITION_CREDENTIAL_MISSING".into());
        }
        let opts = &mut config["recognitionOptions"];
        if !opts.is_null() && !opts.is_object() {
            return Err("INVALID_ARGUMENT".into());
        }
        if let Some(map) = opts.as_object_mut() {
            map.remove("endpoint");
            let field = match key {
                "aliyun-asr" => "aliyunAsrEndpoint",
                "minimax-asr" => "minimaxEndpoint",
                _ => "",
            };
            if let Some(endpoint) = saved["recognition"][field]
                .as_str()
                .filter(|s| !s.is_empty())
            {
                map.insert("endpoint".into(), json!(endpoint));
            }
        }
        opts["apiKey"] = json!(token);
    }
    if config["translationProvider"] == "cloud" {
        let id = config["translationBinding"]
            .as_str()
            .and_then(|b| b.strip_prefix("mt-custom:"))
            .unwrap_or("");
        let (mut opts, key) = profile(app, id)?;
        opts["apiKey"] = json!(key);
        config["translationOptions"] = opts;
    }
    if config["fallbackTranslationProvider"] == "cloud" {
        let fallback = &saved["translation"]["fallback"];
        if fallback["provider"] != "cloud" {
            return Err("invalidConfiguration".into());
        }
        config["fallbackTranslationOptions"] = json!({
            "endpoint": fallback["cloudEndpoint"], "model": fallback["cloudModel"],
            "apiFormat": fallback["cloudApiFormat"], "contextWindow": fallback["cloudContextWindow"],
            "maxOutputTokens": fallback["cloudMaxOutputTokens"], "apiKey": get(app, "fallback-cloud")?,
        });
    }
    Ok(())
}

fn request(app: &AppHandle, path: &str, post: bool) -> reqwest::RequestBuilder {
    let client = &app.state::<Desktop>().client;
    let url = format!("{ACCOUNT}{path}");
    let req = if post {
        client.post(url)
    } else {
        client.get(url)
    };
    req.header(
        "x-hexclave-project-id",
        "bae2912f-8b3b-4d8f-a7df-caff800a1c96",
    )
    .header("x-hexclave-access-type", "client")
    .timeout(Duration::from_secs(12))
}

async fn send(req: reqwest::RequestBuilder) -> Reply {
    let response = req.send().await.map_err(|_| "networkUnavailable")?;
    if !response.status().is_success() {
        return Err(format!(
            "accountRequestFailed:{}",
            response.status().as_u16()
        ));
    }
    response.json().await.map_err(|_| "invalidResponse".into())
}
async fn access_token(app: &AppHandle, refresh: &str) -> Result<String, String> {
    let data = send(
        request(app, "/auth/sessions/current/refresh", true)
            .header("x-hexclave-refresh-token", refresh),
    )
    .await?;
    Ok(data["access_token"]
        .as_str()
        .ok_or("invalidResponse")?
        .into())
}
async fn login(app: &AppHandle, action: &str, id: u64) -> Reply {
    let codes =
        send(request(app, "/auth/cli", true).json(&json!({"expires_in_millis":300000}))).await?;
    let mut confirm =
        url::Url::parse("https://auth.nolax.org/account/handler/cli-auth-confirm").unwrap();
    confirm.query_pairs_mut().append_pair(
        "login_code",
        codes["login_code"].as_str().ok_or("invalidResponse")?,
    );
    let mut page = confirm.join(action).map_err(|_| "invalidResponse")?;
    page.query_pairs_mut()
        .append_pair("after_auth_return_to", confirm.as_str());
    if SIGNING_IN.load(Ordering::SeqCst) != id {
        return Ok(Value::Null);
    }
    app.opener()
        .open_url(page.as_str(), None::<&str>)
        .map_err(|e| e.to_string())?;
    while SIGNING_IN.load(Ordering::SeqCst) == id {
        tokio::time::sleep(Duration::from_secs(3)).await;
        let poll = send(
            request(app, "/auth/cli/poll", true)
                .json(&json!({"polling_code":codes["polling_code"]})),
        )
        .await?;
        if poll["status"] == "waiting" {
            continue;
        }
        if poll["status"] == "expired" {
            return Ok(json!({"status":"expired"}));
        }
        if poll["status"] != "success" {
            break;
        }
        let refresh = poll["refresh_token"].as_str().ok_or("invalidResponse")?;
        let token = access_token(app, refresh).await?;
        let user =
            send(request(app, "/users/me", false).header("x-hexclave-access-token", token)).await?;
        let profile = json!({"name":user["display_name"].as_str().unwrap_or(""),"email":user["primary_email"].as_str().unwrap_or(""),
            "avatarUrl":user["profile_image_url"].as_str().filter(|s|s.starts_with("https://")).unwrap_or("")});
        if SIGNING_IN.load(Ordering::SeqCst) != id {
            break;
        }
        vault::access(
            app,
            "session",
            Some(&json!({"refreshToken":refresh,"profile":profile}).to_string()),
        )?;
        return Ok(json!({"status":"signed-in","profile":profile}));
    }
    Ok(json!({"status":"signed-out"}))
}

pub async fn handle(app: &AppHandle, ch: &str, args: &[Value]) -> Reply {
    let a = args.first().unwrap_or(&Value::Null);
    let key = a.as_str().unwrap_or("");
    if ch.starts_with("translation:") {
        if !matches!(
            key,
            "cloud"
                | "fallback-cloud"
                | "aliyun-asr"
                | "minimax-asr"
                | "deepseek-asr"
                | "mimo-tts"
                | "live-s2s:openai"
                | "live-s2s:gemini"
        ) && !key
            .strip_prefix("cloud-model:")
            .is_some_and(crate::valid_id)
        {
            return Err("INVALID_CREDENTIAL".into());
        }
        return match ch {
            "translation:has-credential" => {
                if let Some(ready) = crate::language::plan_presence(app, key) {
                    return Ok(json!(ready));
                }
                Ok(json!(get(app, key).is_ok_and(|v| !v.is_empty())))
            }
            "translation:set-credential" => {
                let value = args
                    .get(1)
                    .and_then(Value::as_str)
                    .filter(|v| v.len() <= 4096)
                    .ok_or("INVALID_CREDENTIAL")?;
                vault::access(app, key, Some(value))?;
                Ok(Value::Null)
            }
            _ => Err("INVALID_ARGUMENT".into()),
        };
    }
    if ch == "nola-account:subscriber-avatars" {
        let limit = a["limit"].as_u64().unwrap_or(20).clamp(1, 100);
        let mut req =
            request(app, "/payments/subscriber-avatars", false).query(&[("limit", limit)]);
        if let Some(cursor) = a["cursor"].as_str() {
            req = req.query(&[("cursor", cursor)])
        }
        let page = send(req).await?;
        let items: Vec<_> = page["items"]
            .as_array()
            .ok_or("invalidResponse")?
            .iter()
            .map(|v| json!({"id":v["id"],"avatarUrl":v["avatar_url"]}))
            .collect();
        return Ok(json!({"items":items,"nextCursor":page["next_cursor"]}));
    }
    let session = serde_json::from_str::<Value>(&get(app, "session")?).unwrap_or_default();
    let refresh = session["refreshToken"].as_str();
    if ch.starts_with("nola-account:feedback-") {
        let token = access_token(app, refresh.ok_or("FEEDBACK_SIGN_IN_REQUIRED")?).await?;
        let client = &app.state::<Desktop>().client;
        let req = match ch {
            "nola-account:feedback-submit" if a.to_string().len() <= 262144 => {
                client.post(FEEDBACK).json(a)
            }
            "nola-account:feedback-mentions" => client.get(FEEDBACK).query(&[("q", key)]),
            _ => return Err("FEEDBACK_INVALID_MEDIA".into()),
        };
        let response = send(req.bearer_auth(token).timeout(Duration::from_secs(45))).await?;
        if ch.ends_with("mentions") {
            return Ok(Value::Array(
                response
                    .as_array()
                    .ok_or("invalidResponse")?
                    .iter()
                    .filter(|v| v["displayName"].is_string())
                    .map(|v| json!({"id":v["principalId"],"label":v["displayName"]}))
                    .collect(),
            ));
        }
        return Ok(response);
    }
    if ch != "nola-account:command" {
        return Err("INVALID_ARGUMENT".into());
    }
    if key == "cancel" || key == "sign-out" {
        SIGNING_IN.store(0, Ordering::SeqCst);
        if key == "sign-out" {
            vault::access(app, "session", Some(""))?;
        }
        let data = json!({"status":"signed-out"});
        let _ = app.emit_to("main", "nola-account:changed", [&data]);
        return Ok(data);
    }
    if key == "open-pricing" {
        app.opener()
            .open_url("https://www.nolax.org/pricing/", None::<&str>)
            .map_err(|e| e.to_string())?
    }
    if let Some(refresh) = refresh {
        let mut status = json!({"status":"signed-in","profile":session["profile"]});
        if matches!(key, "membership" | "appearance-access") {
            let token = access_token(app, refresh).await?;
            if key == "membership" {
                let summary = send(
                    request(app, "/payments/account-summary", false)
                        .header("x-hexclave-access-token", token),
                )
                .await?;
                status["membership"] = json!(if summary["plus"] == true {
                    "plus"
                } else {
                    "free"
                });
            } else {
                let user = send(
                    request(app, "/users/me", false).header("x-hexclave-access-token", &token),
                )
                .await?;
                let id = user["id"]
                    .as_str()
                    .filter(|id| crate::valid_id(id))
                    .ok_or("invalidResponse")?;
                let item = send(
                    request(
                        app,
                        &format!("/payments/items/user/{id}/nola-plus-appearance"),
                        false,
                    )
                    .header("x-hexclave-access-token", token),
                )
                .await?;
                status["plusAppearance"] = json!(item["quantity"].as_f64().unwrap_or(0.) > 0.);
            }
        }
        return Ok(status);
    }
    let id = LOGIN_ID.fetch_add(1, Ordering::Relaxed);
    if matches!(key, "sign-in" | "sign-up")
        && SIGNING_IN
            .compare_exchange(0, id, Ordering::SeqCst, Ordering::SeqCst)
            .is_ok()
    {
        let app = app.clone();
        let action = key.to_owned();
        tauri::async_runtime::spawn(async move {
            let result =
                tokio::time::timeout(Duration::from_secs(300), login(&app, &action, id)).await;
            let data = match result {
                Ok(Ok(value)) => value,
                Ok(Err(_)) => json!({"status":"failed"}),
                Err(_) => json!({"status":"expired"}),
            };
            if SIGNING_IN
                .compare_exchange(id, 0, Ordering::SeqCst, Ordering::SeqCst)
                .is_err()
            {
                return;
            }
            let _ = app.emit_to("main", "nola-account:changed", [data]);
        });
    }
    Ok(json!({"status":if SIGNING_IN.load(Ordering::SeqCst)!=0{"pending"}else{"signed-out"}}))
}

#[tauri::command]
pub async fn feedback_upload(
    window: tauri::WebviewWindow,
    request: tauri::ipc::Request<'_>,
) -> Reply {
    if window.label() != "main" {
        return Err("INVALID_SENDER".into());
    }
    let app = window.app_handle();
    let header = request
        .headers()
        .get("x-upload-name")
        .and_then(|v| v.to_str().ok())
        .ok_or("FEEDBACK_INVALID_MEDIA")?;
    let name = url::form_urlencoded::parse(header.as_bytes())
        .next()
        .ok_or("FEEDBACK_INVALID_MEDIA")?
        .0
        .to_string();
    let mime = match name
        .rsplit('.')
        .next()
        .unwrap_or("")
        .to_lowercase()
        .as_str()
    {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "gif" => "image/gif",
        "avif" => "image/avif",
        "webp" => "image/webp",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "m4v" => "video/x-m4v",
        _ => return Err("FEEDBACK_INVALID_MEDIA".into()),
    };
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("FEEDBACK_INVALID_MEDIA".into());
    };
    if bytes.is_empty() || name.chars().count() > 255 {
        return Err("FEEDBACK_INVALID_MEDIA".into());
    }
    let limit = if mime.starts_with("video/") { 100 } else { 5 };
    if bytes.len() > limit * 1024 * 1024 {
        return Err("FEEDBACK_MEDIA_TOO_LARGE".into());
    }
    let session = serde_json::from_str::<Value>(&get(app, "session")?).unwrap_or_default();
    let token = access_token(
        app,
        session["refreshToken"]
            .as_str()
            .ok_or("FEEDBACK_SIGN_IN_REQUIRED")?,
    )
    .await?;
    let response = send(
        app.state::<Desktop>()
            .client
            .post(FEEDBACK)
            .query(&[("filename", name)])
            .header("Content-Type", mime)
            .body(bytes.clone())
            .bearer_auth(token)
            .timeout(Duration::from_secs(180)),
    )
    .await?;
    let target = url::Url::parse(FEEDBACK)
        .unwrap()
        .join(
            response["publicUrl"]
                .as_str()
                .ok_or("FEEDBACK_INVALID_MEDIA")?,
        )
        .map_err(|_| "FEEDBACK_INVALID_MEDIA")?;
    if target.scheme() != "https" {
        return Err("FEEDBACK_INVALID_MEDIA".into());
    }
    Ok(json!({"publicUrl":target.as_str()}))
}
