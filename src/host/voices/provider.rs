use super::*;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use futures_util::{SinkExt, StreamExt};
use reqwest::{Client, Method, Url};
use sha2::{Digest, Sha256};
use std::time::Duration;
use tokio_tungstenite::{
    connect_async,
    tungstenite::{client::IntoClientRequest, Message},
};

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
            let part = Part::bytes(assets::decode(file)?)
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
        post = post.body(assets::decode(binary)?)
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

pub(super) async fn handle(app: &AppHandle, a: &Value, b: &Value) -> Reply {
    let settings = crate::settings(app);
    let connection = settings["modelWorkspace"]["connections"]
        .as_array()
        .and_then(|rows| {
            rows.iter()
                .find(|row| row["id"] == *a && row["capability"] == "TTS")
        })
        .ok_or("voiceModelMissing")?;
    let service = field(connection, "service");
    let key = match service {
        "edge-tts" => String::new(),
        "mimo" => crate::auth::get(app, "mimo-tts")?,
        _ => crate::auth::get(app, &format!("cloud-model:{}", field(connection, "id")))?,
    };
    if b.is_null() {
        let scope = json!([
            a,
            connection["endpoint"],
            connection["options"]
                .get("region")
                .unwrap_or(&connection["region"]),
            connection["workspace"],
            connection["options"]["groupId"],
            connection["options"]["appId"],
            format!("{:x}", Sha256::digest(key.as_bytes()))
        ]);
        return Ok(json!(scope.to_string()));
    }
    if b["socket"] == true {
        return tokio::time::timeout(
            Duration::from_secs(30),
            socket(service, connection, &key, b),
        )
        .await
        .map_err(err)?;
    }
    http(service, connection, &key, b).await
}
