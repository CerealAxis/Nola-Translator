//! File-only speech providers used by the workbench and the connection probe.
use super::{json, AppHandle, Reply, Uuid, Value};
use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::{multipart, Client, Url};
use std::time::Duration;

const BAD_ADDRESS: &str = "CLOUD_MODEL_INVALID_ADDRESS";
const BAD_RESPONSE: &str = "CLOUD_MODEL_INVALID_RESPONSE";

fn endpoint(service: &str, configured: &str) -> Result<Url, String> {
    let (fallback, suffix) = match service {
        "whisper-api" => ("https://api.openai.com/v1", "/audio/transcriptions"),
        "mimo-stt-api" => ("https://api.xiaomimimo.com/v1", "/chat/completions"),
        "doubao-asr" => {
            return Url::parse(
                "https://openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash",
            )
            .map_err(|_| BAD_ADDRESS.into())
        }
        _ => return Err("modelNotReady".into()),
    };
    let mut url = Url::parse(if configured.is_empty() {
        fallback
    } else {
        configured
    })
    .map_err(|_| BAD_ADDRESS)?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if !url.username().is_empty()
        || url.password().is_some()
        || !(url.scheme() == "https" || local && url.scheme() == "http")
    {
        return Err(BAD_ADDRESS.into());
    }
    let path = url.path().trim_end_matches('/');
    if !path.ends_with(suffix) {
        url.set_path(&format!("{path}{suffix}"));
    }
    Ok(url)
}

pub(super) async fn transcribe(app: &AppHandle, input: &Value) -> Reply {
    let binding = input["model"]
        .as_str()
        .and_then(|s| s.strip_prefix("cloud:"))
        .ok_or("modelNotReady")?;
    let (service, profile) = binding
        .split_once(':')
        .map_or((binding, None), |(id, profile)| (id, Some(profile)));
    let saved = crate::settings(app);
    let (connection, model) = saved["modelWorkspace"]["connections"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|row| row["capability"] == "ASR" && row["service"] == service)
        .find_map(|row| {
            let model = row["models"]
                .as_array()?
                .iter()
                .find(|model| model["enabled"] == true && model["profileId"].as_str() == profile)?;
            Some((row, model))
        })
        .ok_or("modelNotReady")?;
    let id = connection["id"]
        .as_str()
        .filter(|id| crate::valid_id(id))
        .ok_or("invalidConfiguration")?;
    let key = crate::auth::get(app, &format!("cloud-model:{id}"))?;
    if key.trim().is_empty() {
        return Err("CLOUD_MODEL_KEY_REQUIRED".into());
    }
    let model_id = model["id"].as_str().ok_or("modelNotReady")?;
    let audio = input["audio"]
        .as_str()
        .and_then(|s| s.strip_prefix("data:audio/wav;base64,"))
        .filter(|s| !s.is_empty() && s.len() <= 32 * 1024 * 1024)
        .ok_or("invalidAudio")?;
    let language = input["source"].as_str().unwrap_or("auto");
    let url = endpoint(service, connection["endpoint"].as_str().unwrap_or_default())?;
    let post = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|_| "CLOUD_MODEL_PROVIDER_UNAVAILABLE")?
        .post(url);
    let request = match service {
        "whisper-api" => {
            let file = multipart::Part::bytes(STANDARD.decode(audio).map_err(|_| "invalidAudio")?)
                .file_name("speech.wav")
                .mime_str("audio/wav")
                .map_err(|_| "invalidAudio")?;
            let mut form = multipart::Form::new()
                .part("file", file)
                .text("model", model_id.to_owned());
            if language != "auto" {
                form = form.text("language", language.to_owned());
            }
            post.bearer_auth(key).multipart(form)
        }
        "mimo-stt-api" => {
            if audio.len() > 10_000_000 {
                return Err("invalidAudio".into());
            }
            let language = match language {
                "en" | "zh" => language,
                _ => "auto",
            };
            post.bearer_auth(key).json(&json!({
                "model":model_id, "asr_options":{"language":language},
                "messages":[{"role":"user","content":[{"type":"input_audio",
                    "input_audio":{"data":audio,"format":"wav"}}]}]
            }))
        }
        "doubao-asr" => {
            let mut payload = json!({
                "user": {"uid": "nola"},
                "audio": {"data": audio, "format": "wav"},
                "request": {"model_name": "bigmodel"}
            });
            if language != "auto" {
                payload["audio"]["language"] = json!(match language {
                    "zh" => "zh-CN",
                    "en" => "en-US",
                    "ja" => "ja-JP",
                    "id" => "id-ID",
                    "es" => "es-MX",
                    "pt" => "pt-BR",
                    "de" => "de-DE",
                    "fr" => "fr-FR",
                    "ko" => "ko-KR",
                    "tl" => "fil-PH",
                    "ms" => "ms-MY",
                    _ => return Err("invalidConfiguration".into()),
                });
            }
            post.header("X-Api-Key", key)
                .header("X-Api-Resource-Id", model_id)
                .header("X-Api-Request-Id", Uuid::new_v4().to_string())
                .header("X-Api-Sequence", "-1")
                .json(&payload)
        }
        _ => return Err("modelNotReady".into()),
    };
    let response = request
        .send()
        .await
        .map_err(|_| "CLOUD_MODEL_PROVIDER_UNAVAILABLE")?;
    if !response.status().is_success() {
        return Err(crate::language::http_error(response.status().as_u16(), true).into());
    }
    if service == "doubao-asr" {
        match response
            .headers()
            .get("X-Api-Status-Code")
            .and_then(|v| v.to_str().ok())
        {
            Some("20000000") => (),
            Some("20000003") => return Ok(json!({"text":""})),
            _ => return Err("CLOUD_MODEL_REQUEST_REJECTED".into()),
        }
    }
    let body = response.json::<Value>().await.map_err(|_| BAD_RESPONSE)?;
    let text = match service {
        "whisper-api" => &body["text"],
        "mimo-stt-api" => &body["choices"][0]["message"]["content"],
        _ => &body["result"]["text"],
    };
    Ok(json!({"text":text.as_str().ok_or(BAD_RESPONSE)?}))
}
