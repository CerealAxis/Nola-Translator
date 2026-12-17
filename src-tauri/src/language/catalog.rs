use super::*;
use url::Url;

const BAD_ADDRESS: &str = "CLOUD_MODEL_INVALID_ADDRESS";
const BAD_RESPONSE: &str = "CLOUD_MODEL_INVALID_RESPONSE";
const NO_KEY: &str = "CLOUD_MODEL_KEY_REQUIRED";

fn text(value: &Value) -> &str {
    value.as_str().unwrap_or_default()
}

pub(super) fn http_error(status: u16, key: bool) -> &'static str {
    match status {
        401 if !key => NO_KEY,
        401 => "AUTHENTICATION_FAILED",
        402 => "CLOUD_MODEL_BILLING_REQUIRED",
        403 => "CLOUD_MODEL_ACCESS_DENIED",
        429 => "CLOUD_MODEL_RATE_LIMITED",
        500.. => "CLOUD_MODEL_PROVIDER_UNAVAILABLE",
        _ => "CLOUD_MODEL_REQUEST_REJECTED",
    }
}

fn source_key(app: &AppHandle, request: &Value, url: &Url) -> Result<String, String> {
    let explicit = text(&request["key"]).trim();
    if !explicit.is_empty() {
        return Ok(explicit.to_owned());
    }
    let id = text(&request["sourceId"]);
    if !crate::valid_id(id) {
        return Err(BAD_ADDRESS.into());
    }
    let settings = crate::settings(app);
    let connections = &settings["modelWorkspace"]["connections"];
    let saved = connections
        .as_array()
        .and_then(|items| {
            items
                .iter()
                .find(|s| s["capability"] == "LLM" && s["id"] == id)
        })
        .and_then(|source| source["endpoint"].as_str())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            settings["translation"]["customModels"]
                .as_array()?
                .iter()
                .find(|item| {
                    let profile = text(&item["id"]);
                    if let Some(owner) = connections.as_array().and_then(|list| {
                        list.iter().find(|s| {
                            s["capability"] == "LLM"
                                && s["models"].as_array().is_some_and(|models| {
                                    models.iter().any(|m| m["profileId"] == profile)
                                })
                        })
                    }) {
                        return owner["id"] == id;
                    }
                    profile == id
                        || profile.strip_prefix(id).is_some_and(|suffix| {
                            id.starts_with("provider_")
                                && suffix.starts_with('_')
                                && suffix.len() == 25
                                && suffix[1..].bytes().all(|b| b.is_ascii_hexdigit())
                        })
                })?["endpoint"]
                .as_str()
        })
        .or_else(|| {
            if id == "legacy" {
                settings["translation"]["cloudEndpoint"].as_str()
            } else {
                None
            }
        });
    if saved
        .and_then(|s| Url::parse(s).ok())
        .is_none_or(|saved| saved.origin() != url.origin())
    {
        return Ok(String::new());
    }
    let slot = if id == "legacy" {
        "cloud".to_string()
    } else {
        format!("cloud-model:{id}")
    };
    auth::get(app, &slot)
}

fn number(value: &Value, min: u64) -> Option<u64> {
    value.as_u64().filter(|n| (min..=10_000_000).contains(n))
}

pub(super) async fn list(app: &AppHandle, input: &Value) -> Reply {
    let protocol = text(&input["protocol"]);
    let service = text(&input["service"]);
    let mut url = Url::parse(text(&input["endpoint"])).map_err(|_| BAD_ADDRESS)?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(BAD_ADDRESS.into());
    }
    if protocol == "azure-openai" {
        return Err("CLOUD_MODEL_AZURE_DEPLOYMENT".into());
    }
    let key = source_key(app, input, &url)?;
    if key.is_empty() && url.origin().ascii_serialization() == "https://api.openai.com" {
        return Err(NO_KEY.into());
    }
    let base = url.path().trim_end_matches('/');
    let path = match protocol {
        "anthropic" => format!("{}/v1/models", base.trim_end_matches("/v1")),
        "google-native"
            if !["/v1", "/v1alpha", "/v1beta"]
                .iter()
                .any(|v| base.ends_with(v)) =>
        {
            format!("{base}/v1beta/models")
        }
        "ollama" => format!("{base}/api/tags"),
        "google-native" | "chat-completions" | "chat-responses" => format!("{base}/models"),
        _ => return Err(BAD_ADDRESS.into()),
    };
    url.set_path(&path);
    let mut visited = std::collections::HashSet::new();
    let mut models = Vec::<Value>::new();
    let mut index = HashMap::<String, usize>::new();
    for _ in 0..20 {
        if !visited.insert(url.clone()) {
            break;
        }
        let mut request = app.state::<Desktop>().client.get(url.clone());
        if service == "ssycloud" {
            request = request.header("X-Title", "AstrBot");
        }
        if protocol == "anthropic" {
            request = request.header("anthropic-version", "2023-06-01");
            if matches!(service, "kimi-code" | "kimi-code-global") {
                request = request.header("User-Agent", "astrbot/4.29.4");
            }
            if !key.is_empty() {
                request = request.header("x-api-key", &key);
                if matches!(
                    service,
                    "minimax-token-plan" | "minimax-token-plan-global" | "xiaomi-token-plan"
                ) {
                    request = request.bearer_auth(&key);
                }
            }
        } else if !key.is_empty() {
            request = if protocol == "google-native" {
                request.header("x-goog-api-key", &key)
            } else {
                request.bearer_auth(&key)
            };
        }
        let result = request.send().await.map_err(|_| "NETWORK_UNAVAILABLE")?;
        if matches!(result.status().as_u16(), 404 | 405 | 501) {
            return Err("CLOUD_MODEL_LIST_UNAVAILABLE".into());
        }
        if !result.status().is_success() {
            return Err(http_error(result.status().as_u16(), !key.is_empty()).into());
        }
        let page = result.json::<Value>().await.map_err(|_| BAD_RESPONSE)?;
        let name = matches!(protocol, "google-native" | "ollama");
        let entries = page[if name { "models" } else { "data" }]
            .as_array()
            .ok_or(BAD_RESPONSE)?;
        for item in entries {
            if protocol == "google-native"
                && !item["supportedGenerationMethods"]
                    .as_array()
                    .is_some_and(|a| a.iter().any(|v| v == "generateContent"))
            {
                continue;
            }
            let mut id = text(item.get("id").unwrap_or(&item["name"])).trim();
            if protocol == "google-native" {
                id = id.strip_prefix("models/").unwrap_or(id)
            }
            if id.is_empty() || id.chars().count() > 256 {
                continue;
            }
            let mut entry = json!({"id":id});
            if let Some(value) = item.get("inputTokenLimit") {
                let Some(limit) = number(value, 256) else {
                    continue;
                };
                entry["contextWindow"] = json!(limit);
            }
            if let Some(value) = item.get("outputTokenLimit") {
                let Some(limit) = number(value, 1) else {
                    continue;
                };
                entry["maxOutputTokens"] = json!(limit);
            }
            if let Some(&i) = index.get(id) {
                models[i] = entry;
            } else {
                index.insert(id.to_owned(), models.len());
                models.push(entry);
            }
        }
        let (param, next) = match protocol {
            "google-native" => ("pageToken", text(&page["nextPageToken"])),
            "anthropic" if page["has_more"] == true => ("after_id", text(&page["last_id"])),
            _ => break,
        };
        if next.is_empty() {
            break;
        }
        let others = url
            .query_pairs()
            .into_owned()
            .filter(|(key, _)| key != param)
            .collect::<Vec<_>>();
        url.query_pairs_mut()
            .clear()
            .extend_pairs(others)
            .append_pair(param, next);
    }
    Ok(Value::Array(models))
}

pub(super) async fn probe(app: &AppHandle, input: &Value) -> Reply {
    let binding = text(&input["binding"]);
    let settings = crate::settings(app);
    let recognition = &settings["recognition"];
    match text(&input["capability"]) {
        "S2S" => {
            let slot = match binding {
                "gpt-realtime-translate" => "live-s2s:openai",
                "gemini-4-live-translate" => "live-s2s:gemini",
                "qwen3.8-livetranslate-flash-realtime" | "qwen3.5-livetranslate-flash-realtime" => {
                    "aliyun-asr"
                }
                _ => return Err("invalidConfiguration".into()),
            };
            let key = auth::get(app, slot)?;
            if key.trim().is_empty() {
                return Err(NO_KEY.into());
            }
            let mut req = backend(app, Method::POST, "gateway/s2s-probe")
                .await?
                .header("x-nola-provider-key", key);
            if slot == "aliyun-asr" {
                if text(&recognition["aliyunWorkspaceId"]).is_empty() {
                    return Err("CLOUD_MODEL_WORKSPACE_REQUIRED".into());
                }
                for (header, field) in [
                    ("workspace", "aliyunWorkspaceId"),
                    ("region", "aliyunRegion"),
                    ("endpoint", "aliyunS2sEndpoint"),
                ] {
                    req = req.header(
                        format!("x-nola-provider-{header}"),
                        text(&recognition[field]),
                    );
                }
            }
            response(req.json(&json!({"model":binding}))).await?;
            Ok(json!({}))
        }
        capability @ ("ASR" | "MT") => {
            if !binding.starts_with("cloud:")
                && !(capability == "MT" && binding.starts_with("mt-custom:"))
            {
                return Err("invalidConfiguration".into());
            }
            let mut request = json!({"model":binding,"kind":capability.to_lowercase(),"id":Uuid::new_v4().to_string()});
            match capability {
                "ASR" => {
                    if matches!(binding, "cloud:aliyun" | "cloud:minimax" | "cloud:deepseek") {
                        let slot = format!("{}-asr", &binding[6..]);
                        if auth::get(app, &slot)?.trim().is_empty() {
                            return Err(NO_KEY.into());
                        }
                        if binding == "cloud:aliyun"
                            && text(&recognition["aliyunWorkspaceId"]).is_empty()
                        {
                            return Err("CLOUD_MODEL_WORKSPACE_REQUIRED".into());
                        }
                    }
                    request["audio"] = input["audio"].clone();
                    request["source"] = json!("auto");
                }
                _ => {
                    request["text"] = json!("Hello.");
                    request["source"] = json!("en");
                    request["target"] = json!("zh");
                }
            }
            let result = crate::services::direct(app, &request, false).await?;
            if capability == "MT" && text(&result["text"]).trim().is_empty() {
                return Err("CLOUD_MODEL_NO_TRANSLATION".into());
            }
            Ok(json!({}))
        }
        _ => Err("invalidConfiguration".into()),
    }
}

pub(super) async fn card(app: &AppHandle, args: &[Value]) -> Reply {
    static ACTIVE: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(4);
    let _permit = ACTIVE.acquire().await.map_err(|_| "NETWORK_UNAVAILABLE")?;
    let repo = args
        .first()
        .and_then(Value::as_str)
        .ok_or("模型仓库名无效")?;
    if repo.len() > 256
        || !regex::Regex::new(r"^[A-Za-z0-9][A-Za-z0-9_.-]*/[A-Za-z0-9][A-Za-z0-9_.-]*$")
            .unwrap()
            .is_match(repo)
    {
        return Err("模型仓库名无效".into());
    }
    let rev = args
        .get(1)
        .filter(|s| !s.is_null())
        .map(|s| s.as_str().unwrap_or(""))
        .unwrap_or("main");
    if rev != "main" && (rev.len() != 40 || !rev.bytes().all(|b| b.is_ascii_hexdigit())) {
        return Err("模型版本无效".into());
    }
    let network = &crate::settings(app)["network"];
    let host = if network["useHuggingFaceMirror"] == true && args.get(2) == Some(&Value::Bool(true))
    {
        "hf-mirror.com"
    } else {
        "huggingface.co"
    };
    let proxy = text(&network["proxyUrl"]).trim();
    let client = if network["proxyForModelDownload"] == true && !proxy.is_empty() {
        reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .proxy(reqwest::Proxy::all(proxy).map_err(|_| BAD_ADDRESS)?)
            .build()
            .map_err(|_| "NETWORK_UNAVAILABLE")?
    } else {
        app.state::<Desktop>().client.clone()
    };
    let mut result = client
        .get(format!("https://{host}/{repo}/raw/{rev}/README.md"))
        .timeout(Duration::from_secs(8))
        .send()
        .await
        .map_err(|_| "NETWORK_UNAVAILABLE")?;
    if result.status().as_u16() == 404 {
        return Ok(json!(""));
    }
    if !result.status().is_success() {
        return Err(format!("模型介绍获取失败 ({})", result.status().as_u16()));
    }
    let mut bytes = Vec::new();
    const LIMIT: usize = 256 * 1024;
    while bytes.len() < LIMIT {
        let Some(chunk) = result.chunk().await.map_err(|_| "NETWORK_UNAVAILABLE")? else {
            break;
        };
        bytes.extend_from_slice(&chunk[..chunk.len().min(LIMIT - bytes.len())]);
    }
    Ok(json!(String::from_utf8_lossy(&bytes)))
}
