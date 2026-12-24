mod catalog;
pub(crate) use catalog::http_error;
pub(crate) use catalog::probe;
mod plan;
use crate::{
    auth,
    engine::{backend, response},
    Desktop, Reply,
};
pub use plan::plan_presence;
use reqwest::Method;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{LazyLock, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::oneshot;
use uuid::Uuid;

static ACTIVE: LazyLock<Mutex<HashMap<String, Option<oneshot::Sender<()>>>>> =
    LazyLock::new(Default::default);

async fn stream(app: &AppHandle, id: &str, req: reqwest::RequestBuilder) -> Reply {
    let mut resp = req.send().await.map_err(|e| {
        if e.is_timeout() {
            "REQUEST_TIMEOUT"
        } else {
            "NETWORK_UNAVAILABLE"
        }
    })?;
    if !resp.status().is_success() {
        return Err(catalog::http_error(resp.status().as_u16(), true).into());
    }
    let mut buffer = Vec::new();
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| e.without_url().to_string())?
    {
        buffer.extend_from_slice(&chunk);
        if buffer.len() > 16 * 1024 * 1024 {
            return Err("Invalid model response".into());
        }
        let complete = match std::str::from_utf8(&buffer) {
            Ok(_) => buffer.len(),
            Err(e) if e.error_len().is_none() => e.valid_up_to(),
            Err(_) => return Err("Invalid model response".into()),
        };
        let text =
            String::from_utf8(buffer.drain(..complete).collect()).map_err(|e| e.to_string())?;
        app.emit_to("main", "workbench:chunk", json!([{"id":id,"chunk":text}]))
            .map_err(|e| e.to_string())?;
    }
    if !buffer.is_empty() {
        return Err("Incomplete model response".into());
    }
    Ok(Value::Null)
}
async fn provider(
    app: &AppHandle,
    id: &str,
    mut body: Value,
    streaming: bool,
) -> Result<reqwest::RequestBuilder, String> {
    let (profile, key) = auth::profile(app, id)?;
    let saved = crate::settings(app);
    let connection = saved["modelWorkspace"]["connections"]
        .as_array()
        .and_then(|list| {
            list.iter().find(|item| {
                item["capability"] == "LLM"
                    && item["models"]
                        .as_array()
                        .is_some_and(|list| list.iter().any(|m| m["profileId"] == id))
            })
        })
        .unwrap_or(&Value::Null);
    let protocol = connection["protocol"].as_str().unwrap_or_default();
    let service = connection["service"].as_str().unwrap_or_default();
    if service == "chatgpt-plan" {
        if !streaming {
            return Err("CHATGPT_PLAN_REQUIRES_STREAMING".into());
        }
        body["model"] = profile["model"].clone();
        return plan::responses(
            app,
            connection["id"].as_str().ok_or("invalidConfiguration")?,
            body,
        )
        .await;
    }
    let base = profile["endpoint"]
        .as_str()
        .ok_or("invalidConfiguration")?
        .trim_end_matches('/');
    let model = profile["model"].as_str().ok_or("invalidConfiguration")?;
    let api = profile["apiFormat"].as_str().unwrap_or_default();
    let parse = |url: &str| url::Url::parse(url).map_err(|_| "invalidConfiguration".to_string());
    let google = streaming && protocol == "google-native";
    let azure = protocol == "azure-openai";
    let anthropic = streaming && api == "anthropic" && !azure && !google;
    let mut target = if google {
        if !body["contents"].is_array() {
            return Err("Missing messages".into());
        }
        let mut url = parse(base)?;
        if !["/v1", "/v1beta", "/v1alpha"]
            .iter()
            .any(|s| base.ends_with(s))
        {
            url.path_segments_mut()
                .map_err(|_| "invalidConfiguration")?
                .push("v1beta");
        }
        url.path_segments_mut()
            .map_err(|_| "invalidConfiguration")?
            .extend([
                "models",
                &format!(
                    "{}:streamGenerateContent",
                    model.trim_start_matches("models/")
                ),
            ]);
        url.query_pairs_mut().append_pair("alt", "sse");
        url
    } else if azure && base.ends_with("/openai/v1") {
        parse(&format!("{base}/chat/completions"))?
    } else if azure {
        let mut url = parse(base.trim_end_matches("/openai"))?;
        url.path_segments_mut()
            .map_err(|_| "invalidConfiguration")?
            .extend(["openai", "deployments", model, "chat", "completions"]);
        url.query_pairs_mut().append_pair(
            "api-version",
            connection["workspace"]
                .as_str()
                .filter(|s| !s.is_empty())
                .unwrap_or("2024-05-01-preview"),
        );
        url
    } else if anthropic {
        parse(&format!("{}/v1/messages", base.trim_end_matches("/v1")))?
    } else if streaming && api == "chat-responses" {
        if body["input"].is_null() {
            return Err("Missing input".into());
        }
        parse(&format!(
            "{}/responses",
            base.trim_end_matches("/responses")
        ))?
    } else {
        let base = base.trim_end_matches("/chat/completions");
        let extra = if api == "ollama" && !base.ends_with("/v1") {
            "/v1"
        } else {
            ""
        };
        parse(&format!("{base}{extra}/chat/completions"))?
    };
    if !matches!(target.scheme(), "http" | "https") {
        return Err("invalidConfiguration".into());
    }
    if !google {
        if !body["messages"].is_array() && !(streaming && api == "chat-responses") {
            return Err("Missing messages".into());
        }
        body["model"] = json!(model);
        body["stream"] = json!(streaming);
    }
    if key.is_empty() && target.origin().ascii_serialization() == "https://api.openai.com" {
        return Err("CLOUD_MODEL_KEY_REQUIRED".into());
    }
    target.set_fragment(None);
    let mut req = app.state::<Desktop>().client.post(target);
    if anthropic {
        req = req.header("anthropic-version", "2023-06-01");
        if !key.is_empty() {
            req = req.header("x-api-key", &key);
        }
        if matches!(
            service,
            "minimax-token-plan" | "minimax-token-plan-global" | "xiaomi-token-plan"
        ) {
            req = req.bearer_auth(&key);
        }
    } else if !key.is_empty() {
        req = if google {
            req.header("x-goog-api-key", key)
        } else if azure {
            req.header("api-key", key)
        } else {
            req.bearer_auth(key)
        };
    }
    if matches!(service, "kimi-code" | "kimi-code-global") {
        req = req.header("User-Agent", "astrbot/4.29.4");
    }
    if service == "ssycloud" {
        req = req.header("X-Title", "AstrBot");
    }
    Ok(req.timeout(Duration::from_secs(120)).json(&body))
}

pub(crate) fn local_context_window(saved: &Value, model: &str) -> u64 {
    saved["modelWorkspace"]["localChat"][model]["contextWindow"]
        .as_u64()
        .unwrap_or(32768)
}

pub async fn chat(
    app: &AppHandle,
    binding: &str,
    mut body: Value,
    stream_id: Option<&str>,
) -> Reply {
    if !body.is_object() {
        return Err("Invalid request".into());
    }
    let mut close = None;
    let send = async {
        let mut open = None;
        let post = if let Some(id) = binding
            .strip_prefix("mt-custom:")
            .or_else(|| binding.strip_prefix("custom:"))
        {
            provider(app, id, body, stream_id.is_some()).await?
        } else {
            if !body["messages"].is_array() {
                return Err("Missing messages".into());
            }
            let model = binding.strip_prefix("resource:").unwrap_or(binding);
            let shared = crate::gateway::direct_language_model_lease(app, model).await?;
            let owned = shared.is_none();
            let id = shared.unwrap_or_else(|| Uuid::new_v4().to_string());
            let path = format!("gateway/language-models/{id}");
            if owned {
                let context = local_context_window(&crate::settings(app), model);
                open = Some(
                    backend(app, Method::POST, "gateway/language-models")
                        .await?
                        .json(&json!({
                            "model":model,"lease_id":id,"max_concurrency":1,"context_window":context})),
                );
                close = Some(backend(app, Method::DELETE, &path).await?);
            }
            body["model"] = json!(model);
            body["stream"] = json!(stream_id.is_some());
            backend(app, Method::POST, &format!("{path}/chat/completions"))
                .await?
                .json(&body)
        };
        if let Some(acquire) = open {
            response(acquire).await?;
        }
        if let Some(id) = stream_id {
            stream(app, id, post).await
        } else {
            response(post).await
        }
    };
    let result = if let Some(id) = stream_id {
        let (tx, rx) = oneshot::channel();
        {
            let mut map = ACTIVE.lock().unwrap();
            if map.contains_key(id) {
                return Err("Duplicate stream".into());
            }
            map.insert(id.to_string(), Some(tx));
        }
        let result = tokio::select! {r=send=>r,_=rx=>Err("Cancelled".into())};
        ACTIVE.lock().unwrap().remove(id);
        result
    } else {
        send.await
    };
    if let Some(close) = close {
        let _ = close.timeout(Duration::from_secs(5)).send().await;
    }
    result
}

pub async fn handle(app: &AppHandle, channel: &str, input: &Value) -> Reply {
    if channel == "app:language-model:cancel" {
        let key = input.as_str().ok_or("Invalid id")?;
        if let Some(tx) = ACTIVE.lock().unwrap().get_mut(key).and_then(Option::take) {
            let _ = tx.send(());
        }
        return Ok(Value::Null);
    }
    let id = input["id"]
        .as_str()
        .filter(|s| Uuid::parse_str(s).is_ok())
        .ok_or("Invalid id")?;
    let model = input["model"].as_str().ok_or("modelNotReady")?;
    let result = chat(app, model, input["body"].clone(), Some(id)).await;
    if result.is_ok() {
        app.emit_to(
            "main",
            "workbench:chunk",
            json!([{"id":id,"chunk":"","done":true}]),
        )
        .map_err(|e| e.to_string())?;
    }
    result
}

pub async fn cloud(app: &AppHandle, channel: &str, args: &[Value]) -> Reply {
    let input = args.first().ok_or("invalidConfiguration")?;
    match channel {
        "hub:model-card" => catalog::card(app, args).await,
        "cloud-model:list" => {
            tokio::time::timeout(Duration::from_secs(15), catalog::list(app, input))
                .await
                .map_err(|_| "REQUEST_TIMEOUT")?
        }
        "cloud-model:chatgpt-plan" => plan::handle(app, input).await,
        _ => Err("invalidConfiguration".into()),
    }
}
