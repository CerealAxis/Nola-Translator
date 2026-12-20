use super::{auth, backend, response, settings, AppHandle, Method, Reply, Uuid, Value};
use serde_json::json;

// Scene overrides can select a different enabled model without exposing it on the public API.
pub(super) fn check_enabled(app: &AppHandle, kind: &str, binding: &str) -> Result<(), String> {
    let saved = settings(app);
    let policy = &saved["modelPolicy"]["enabled"];
    if policy[format!("{kind}:{binding}")] == false {
        return Err("modelNotReady".into());
    }
    if let Some(profile) = binding
        .strip_prefix("mt-custom:")
        .or_else(|| binding.strip_prefix("custom:"))
    {
        for source in saved["modelWorkspace"]["connections"]
            .as_array()
            .into_iter()
            .flatten()
        {
            if let Some(model) = source["models"]
                .as_array()
                .into_iter()
                .flatten()
                .find(|model| model["profileId"] == profile)
            {
                if model["enabled"] != true
                    || (kind == "mt" && source["service"] == "chatgpt-plan")
                    || (kind == "llm" && source["capability"] == "MT")
                {
                    return Err("modelNotReady".into());
                }
            }
        }
    }
    Ok(())
}

pub(super) async fn execute(app: &AppHandle, request: &Value, inspect: bool) -> Reply {
    let kind = request["kind"].as_str().ok_or("invalidConfiguration")?;
    let binding = request["model"].as_str().ok_or("modelNotReady")?;
    if kind == "ocr" {
        return super::ocr::infer(app, binding, &request["input"], false).await;
    }
    if kind == "llm" {
        return crate::language::chat(app, binding, request["body"].clone(), None).await;
    }
    let id = request["id"]
        .as_str()
        .map(str::to_owned)
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let custom = binding
        .strip_prefix("mt-custom:")
        .or_else(|| binding.strip_prefix("custom:"));
    let model = if custom.is_some() {
        "custom-mt"
    } else {
        binding
            .split_once(':')
            .map(|(_, name)| name)
            .unwrap_or(binding)
    };
    if kind == "asr"
        && matches!(
            model.split(':').next(),
            Some("whisper-api" | "mimo-stt-api" | "doubao-asr")
        )
    {
        return super::asr::transcribe(app, request).await;
    }
    if model.is_empty() || model.contains(':') {
        return Err("modelNotReady".into());
    }
    let mut post = backend(app, Method::POST, "gateway/infer").await?;
    let mut data = json!({"id":id,"model":model,"kind":if inspect && kind=="tts"{"tts-voices"}else{kind},
        "task_mode":request["taskMode"].as_str().unwrap_or("offline"),"max_concurrency":1});
    let saved = settings(app);
    let mut fields = vec![];
    match kind {
        "asr" => {
            if matches!(model, "aliyun" | "minimax" | "deepseek") {
                post = post.headers(crate::gateway::asr_headers(app, model)?);
            }
            let audio = request["audio"].as_str().ok_or("invalidAudio")?;
            data["audio"] = if audio.starts_with("data:") {
                json!(audio)
            } else {
                json!(format!("data:audio/wav;base64,{audio}"))
            };
            data["scene"] = json!(match request["textScene"].as_str() {
                Some(scene @ ("recording" | "voice-input" | "voice-translate" | "none")) => scene,
                _ if request["scenario"] == "video" => "video",
                _ if request["scenario"] == "meeting" => "meeting",
                _ => "tool",
            });
            fields.extend(["source", "batch"]);
        }
        "mt" => {
            if request["textScene"] == "game:offline" && request["taskMode"] == "offline" {
                let default_limit = if binding.starts_with("resource:") {
                    1
                } else {
                    10
                };
                let configured = saved["modelGateway"]["concurrency"]["mt"]
                    .as_u64()
                    .filter(|limit| *limit > 0)
                    .unwrap_or(default_limit);
                let requested = request["maxConcurrency"].as_u64().unwrap_or(1);
                data["max_concurrency"] = json!(requested.clamp(1, configured));
            }
            let mt = &saved["translation"];
            let opts = if let Some(profile) = custom {
                let (opts, token) = auth::profile(app, profile)?;
                if !token.is_empty() {
                    post = post.header("x-nola-provider-key", token)
                }
                opts
            } else if model == "mymemory" {
                json!({"endpoint":mt["mymemoryEndpoint"],"email":mt["mymemoryEmail"]})
            } else {
                mt["providerOverrides"][model].clone()
            };
            for (key, header) in [
                ("endpoint", "endpoint"),
                ("email", "email"),
                ("model", "model"),
                ("apiFormat", "api-format"),
                ("apiService", "api-service"),
                ("apiVersion", "api-version"),
                ("reasoningEffort", "reasoning-effort"),
                ("maxOutputTokens", "max-output-tokens"),
                ("contextWindow", "context-window"),
            ] {
                let value = &opts[key];
                if value.is_number() {
                    post = post.header(format!("x-nola-provider-{header}"), value.to_string())
                }
                if let Some(value) = value.as_str().filter(|s| !s.is_empty()) {
                    post = post.header(format!("x-nola-provider-{header}"), value)
                }
            }
            data["scene"] = json!(match request["textScene"].as_str() {
                Some(scene @ ("recording" | "voice-input" | "screen" | "comic:text")) => scene,
                Some("voice-translate") => "voice-input",
                Some("game:offline") => "game:text",
                _ => match request["scenario"].as_str() {
                    Some(scene @ ("video" | "meeting" | "document")) => scene,
                    Some("game") => "game:text",
                    _ => "general",
                },
            });
            fields.extend(["source", "target", "text", "image", "glossary"]);
            if request["skipUnsupportedGlossary"] == true {
                data["skip_unsupported_glossary"] = json!(true)
            }
        }
        "tts" => {
            if model == "mimo-v2.5-tts" {
                post = post.header("x-nola-tts-key", auth::get(app, "mimo-tts")?)
            }
            if !inspect {
                data["schema_version"] = json!(1);
                data["response_format"] = json!(if request["output"]["format"] == "mp3" {
                    "mp3"
                } else {
                    "wav"
                });
                if request["conditioning"]["kind"] == "reference-audio" {
                    data["reference_audio"] = request["audio"].clone()
                }
                fields.extend([
                    "text",
                    "voice",
                    "target",
                    "conditioning",
                    "controls",
                    "output",
                ]);
            }
        }
        _ => return Err("invalidConfiguration".into()),
    }
    for key in fields {
        if !request[key].is_null() {
            data[key] = request[key].clone()
        }
    }
    response(post.json(&data)).await
}
