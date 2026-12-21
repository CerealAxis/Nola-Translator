use super::{auth, inference, json, settings, AppHandle, Reply, Uuid, Value};
use crate::voices::decode_asset;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use futures_util::{SinkExt, StreamExt};
use reqwest::{Client, Method, Url};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    sync::{LazyLock, Mutex},
    time::Duration,
};
use tokio::sync::watch;
use tokio_tungstenite::{
    connect_async,
    tungstenite::{client::IntoClientRequest, Message},
};

type SpeechGrants = HashMap<String, (String, watch::Receiver<()>)>;
static GRANTS: LazyLock<Mutex<SpeechGrants>> = LazyLock::new(Default::default);

pub(crate) struct SpeechGrant {
    id: String,
    _lifetime: watch::Sender<()>,
}

impl SpeechGrant {
    pub(crate) fn new(binding: &str) -> Result<Self, String> {
        let id = Uuid::new_v4().to_string();
        let (lifetime, receiver) = watch::channel(());
        GRANTS
            .lock()
            .map_err(|_| "ttsUnavailable")?
            .insert(id.clone(), (binding.to_owned(), receiver));
        Ok(Self {
            id,
            _lifetime: lifetime,
        })
    }

    pub(crate) fn id(&self) -> &str {
        &self.id
    }
}

impl Drop for SpeechGrant {
    fn drop(&mut self) {
        if let Ok(mut grants) = GRANTS.lock() {
            grants.remove(&self.id);
        }
    }
}

fn authorized(id: &Value) -> Result<(String, watch::Receiver<()>), String> {
    let id = id.as_str().ok_or("ttsUnavailable")?;
    GRANTS
        .lock()
        .map_err(|_| "ttsUnavailable")?
        .get(id)
        .cloned()
        .ok_or_else(|| "ttsUnavailable".into())
}

pub(super) async fn execute<T>(
    permit: &Value,
    binding: &str,
    operation: impl std::future::Future<Output = Result<T, String>>,
) -> Result<T, String> {
    let (approved, lifetime) = authorized(permit)?;
    if binding != approved {
        return Err("voiceModelMissing".into());
    }
    while_authorized(lifetime, operation).await
}

async fn while_authorized<T>(
    mut lifetime: watch::Receiver<()>,
    operation: impl std::future::Future<Output = Result<T, String>>,
) -> Result<T, String> {
    tokio::select! {
        biased;
        _ = lifetime.changed() => Err("Cancelled".into()),
        result = operation => result,
    }
}

fn err(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn field<'a>(v: &'a Value, name: &str) -> &'a str {
    v[name].as_str().unwrap_or("")
}

fn endpoint(service: &str, connection: &Value, url: &Url) -> Result<bool, String> {
    if url.scheme() != "https"
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("voiceEndpointInvalid".into());
    }
    let host = url.host_str().unwrap();
    if service == "dashscope-tts" && host.contains(".oss-") && host.ends_with(".aliyuncs.com") {
        return Ok(false);
    }
    let configured = field(connection, "endpoint");
    let region = connection["options"]["region"]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or("eastus");
    let expected = if !configured.is_empty() {
        configured.replacen("wss:", "https:", 1)
    } else {
        match service {
            "openai-tts-api" => "https://api.openai.com".into(),
            "mimo" => "https://api.xiaomimimo.com".into(),
            "elevenlabs-tts" => "https://api.elevenlabs.io".into(),
            "minimax-tts" => "https://api.minimax.chat".into(),
            "fishaudio-tts" => "https://api.fish.audio".into(),
            "dashscope-tts" => "https://dashscope.aliyuncs.com".into(),
            "gemini-tts" => "https://generativelanguage.googleapis.com".into(),
            "volcengine-tts" => "https://openspeech.bytedance.com".into(),
            "edge-tts" => "https://speech.platform.bing.com".into(),
            "azure-tts" if crate::valid_id(region) => {
                format!("https://{region}.tts.speech.microsoft.com")
            }
            _ => return Err("voiceEndpointInvalid".into()),
        }
    };
    if service == "azure-tts"
        && crate::valid_id(region)
        && host == format!("{region}.tts.speech.microsoft.com")
        && url.path() == "/cognitiveservices/voices/list"
    {
        return Ok(true);
    }
    if Url::parse(&expected).map_err(err)?.origin() != url.origin() {
        return Err("voiceEndpointInvalid".into());
    }
    Ok(service != "edge-tts")
}

fn multipart(values: &Value) -> Result<reqwest::multipart::Form, String> {
    use reqwest::multipart::{Form, Part};
    let mut form = Form::new();
    for row in values.as_array().ok_or("invalidFile")? {
        let name = field(row, "name").to_owned();
        form = if let Some(file) = row["file"].as_str() {
            let part = Part::bytes(decode_asset(file)?)
                .file_name(field(row, "filename").to_owned())
                .mime_str(field(row, "mime"))
                .map_err(err)?;
            form.part(name, part)
        } else {
            form.text(name, field(row, "value").to_owned())
        }
    }
    Ok(form)
}

async fn http(service: &str, connection: &Value, key: &str, request: &Value) -> Reply {
    let url = Url::parse(field(request, "url")).map_err(err)?;
    let authorized = endpoint(service, connection, &url)?;
    let method = match field(request, "method") {
        "GET" => Method::GET,
        "POST" => Method::POST,
        "DELETE" => Method::DELETE,
        _ => return Err("voiceEndpointInvalid".into()),
    };
    if !authorized && method != Method::GET {
        return Err("voiceEndpointInvalid".into());
    }
    let client = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(err)?;
    let mut post = client.request(method, url);
    if authorized {
        if key.is_empty() {
            return Err("CLOUD_MODEL_KEY_REQUIRED".into());
        }
        post = match service {
            "elevenlabs-tts" => post.header("xi-api-key", key),
            "azure-tts" => post.header("Ocp-Apim-Subscription-Key", key),
            "gemini-tts" => post.header("x-goog-api-key", key),
            "volcengine-tts" => post.header("Authorization", format!("Bearer;{key}")),
            _ => post.bearer_auth(key),
        };
    }
    for header in ["content-type", "model", "x-microsoft-outputformat"] {
        if let Some(value) = request["headers"][header].as_str() {
            post = post.header(header, value)
        }
    }
    if let Some(body) = request["body"].as_str() {
        if service == "volcengine-tts" {
            let mut data: Value = serde_json::from_str(body).map_err(err)?;
            if !data["app"].is_object() {
                return Err("invalidConfiguration".into());
            }
            data["app"]["token"] = json!(key);
            post = post.json(&data)
        } else {
            post = post.body(body.to_owned())
        }
    } else if !request["form"].is_null() {
        post = post.multipart(multipart(&request["form"])?)
    } else if let Some(binary) = request["binary"].as_str() {
        post = post.body(decode_asset(binary)?)
    }
    let mut res = post.send().await.map_err(|_| "provider_failed")?;
    let status = res.status();
    let mut bytes = vec![];
    while let Some(chunk) = res.chunk().await.map_err(|_| "provider_failed")? {
        if bytes.len() + chunk.len() > 48 * 1024 * 1024 {
            return Err("voiceReferenceTooLarge".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(
        json!({"status":status.as_u16(),"data":if status.is_success(){BASE64.encode(bytes)}else{String::new()}}),
    )
}

async fn socket(service: &str, connection: &Value, key: &str, input: &Value) -> Reply {
    let edge = service == "edge-tts";
    let url = if edge {
        let mut url = Url::parse(
            "wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1",
        )
        .unwrap();
        url.query_pairs_mut()
            .append_pair("TrustedClientToken", field(input, "client"))
            .append_pair("Sec-MS-GEC", field(input, "signature"))
            .append_pair("Sec-MS-GEC-Version", "2-143.0.3650.96")
            .append_pair("ConnectionId", &Uuid::new_v4().simple().to_string());
        url
    } else if service == "dashscope-tts" {
        let endpoint = connection["endpoint"]
            .as_str()
            .filter(|s| !s.is_empty())
            .unwrap_or("wss://dashscope.aliyuncs.com/api-ws/v1/inference");
        Url::parse(endpoint).map_err(err)?
    } else {
        return Err("voiceEndpointInvalid".into());
    };
    if url.scheme() != "wss" {
        return Err("voiceEndpointInvalid".into());
    }
    let mut request = url.as_str().into_client_request().map_err(err)?;
    if !edge {
        if key.is_empty() {
            return Err("CLOUD_MODEL_KEY_REQUIRED".into());
        }
        request.headers_mut().insert(
            "Authorization",
            format!("Bearer {key}").parse().map_err(err)?,
        );
    }
    let (mut socket, _) = connect_async(request)
        .await
        .map_err(|_| "provider_failed")?;
    let task = Uuid::new_v4().simple().to_string();
    let packet = |action: &str, payload: Value| {
        Message::text(json!({"header":{"action":action,"task_id":task,"streaming":"duplex"},"payload":payload}).to_string())
    };
    if edge {
        let config = json!({"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}});
        socket.send(Message::text(format!("Content-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n{config}"))).await.map_err(err)?;
        socket
            .send(Message::text(format!(
                "X-RequestId:{task}\r\nContent-Type:application/ssml+xml\r\nPath:ssml\r\n\r\n{}",
                field(input, "ssml")
            )))
            .await
            .map_err(err)?;
    } else {
        let payload = json!({"task_group":"audio","task":"tts","function":"SpeechSynthesizer","model":input["model"],
            "parameters":{"text_type":"PlainText","voice":input["voice"],"format":"wav","sample_rate":24000},"input":{}});
        socket
            .send(packet("run-task", payload))
            .await
            .map_err(err)?;
    }
    let mut bytes = vec![];
    while let Some(msg) = socket.next().await {
        match msg.map_err(|_| "provider_failed")? {
            Message::Binary(data) => {
                let offset = if edge && data.len() > 1 {
                    u16::from_be_bytes([data[0], data[1]]) as usize + 2
                } else {
                    0
                };
                if bytes.len() + data.len() > 32 * 1024 * 1024 {
                    return Err("voiceReferenceTooLarge".into());
                }
                bytes.extend_from_slice(data.get(offset..).ok_or("ttsInvalidAudio")?)
            }
            Message::Text(text) => {
                if edge {
                    if text.contains("Path:turn.end") {
                        return Ok(json!(BASE64.encode(bytes)));
                    }
                    continue;
                }
                let data: Value = serde_json::from_str(&text).map_err(err)?;
                if data["header"]["task_id"] != task {
                    continue;
                }
                match field(&data["header"], "event") {
                    "task-started" => {
                        socket
                            .send(packet(
                                "continue-task",
                                json!({"input":{"text":input["text"]}}),
                            ))
                            .await
                            .map_err(err)?;
                        socket
                            .send(packet("finish-task", json!({"input":{}})))
                            .await
                            .map_err(err)?;
                    }
                    "task-finished" => return Ok(json!(BASE64.encode(bytes))),
                    "task-failed" => return Err("provider_failed".into()),
                    _ => {}
                }
            }
            _ => {}
        }
    }
    Err("ttsNoAudio".into())
}

pub(super) enum Action<'a> {
    Scope,
    Library(&'a Value),
    Synthesize(&'a Value, &'a Value),
}

fn library_request(service: &str, request: &Value) -> Result<(), String> {
    let url = Url::parse(field(request, "url")).map_err(err)?;
    let allowed = match (service, field(request, "method"), url.path()) {
        ("azure-tts", "GET", "/cognitiveservices/voices/list")
        | ("edge-tts", "GET", "/consumer/speech/synthesize/readaloud/voices/list")
        | (
            "minimax-tts",
            "POST",
            "/v1/get_voice" | "/v1/voice_design" | "/v1/files/upload" | "/v1/voice_clone"
            | "/v1/delete_voice",
        )
        | ("dashscope-tts", "POST", "/api/v1/services/audio/tts/customization")
        | (
            "elevenlabs-tts",
            "POST",
            "/v1/voices/add" | "/v1/text-to-voice" | "/v1/text-to-voice/design",
        )
        | ("fishaudio-tts", "POST", "/model" | "/v1/voice-design") => true,
        ("elevenlabs-tts", "GET", path) => {
            path.ends_with("/models")
                || path.ends_with("/v2/voices")
                || path.starts_with("/v1/voices/")
        }
        ("elevenlabs-tts", "DELETE", path) => path.starts_with("/v1/voices/"),
        ("fishaudio-tts", "GET" | "DELETE", path) => path.starts_with("/model/"),
        _ => false,
    };
    if !allowed || request["socket"] == true {
        return Err("voiceEndpointInvalid".into());
    }
    Ok(())
}

fn model_matches(connection: &Value, binding: &str) -> bool {
    let Some(binding) = binding.strip_prefix("cloud:") else {
        return false;
    };
    let (service, profile) = binding
        .split_once(':')
        .map_or((binding, None), |(service, profile)| {
            (service, Some(profile))
        });
    let service = if service == "mimo-v2.5-tts" {
        "mimo"
    } else {
        service
    };
    connection["service"] == service
        && connection["models"].as_array().is_some_and(|models| {
            models
                .iter()
                .any(|model| model["enabled"] == true && model["profileId"].as_str() == profile)
        })
}

pub(super) async fn handle(app: &AppHandle, connection_id: &Value, action: Action<'_>) -> Reply {
    let settings = settings(app);
    let connection = settings["modelWorkspace"]["connections"]
        .as_array()
        .and_then(|rows| {
            rows.iter()
                .find(|row| row["id"] == *connection_id && row["capability"] == "TTS")
        })
        .ok_or("voiceModelMissing")?;
    let service = field(connection, "service");
    let read_key = || match service {
        "edge-tts" => Ok(String::new()),
        "mimo" => auth::get(app, "mimo-tts"),
        _ => auth::get(app, &format!("cloud-model:{}", field(connection, "id"))),
    };
    match action {
        Action::Scope => {
            let key = read_key()?;
            let scope = json!([
                connection_id,
                connection["endpoint"],
                connection["options"]
                    .get("region")
                    .unwrap_or(&connection["region"]),
                connection["workspace"],
                connection["options"]["groupId"],
                connection["options"]["appId"],
                format!("{:x}", Sha256::digest(key.as_bytes()))
            ]);
            Ok(json!(scope.to_string()))
        }
        Action::Library(request) => {
            library_request(service, request)?;
            http(service, connection, &read_key()?, request).await
        }
        Action::Synthesize(permit, request) => {
            let (binding, lifetime) = authorized(permit)?;
            if !model_matches(connection, &binding) {
                return Err("voiceModelMissing".into());
            }
            inference::check_enabled(app, "tts", &binding)?;
            let key = read_key()?;
            while_authorized(lifetime, async {
                if request["socket"] == true {
                    tokio::time::timeout(
                        Duration::from_secs(30),
                        socket(service, connection, &key, request),
                    )
                    .await
                    .map_err(err)?
                } else {
                    http(service, connection, &key, request).await
                }
            })
            .await
        }
    }
}
