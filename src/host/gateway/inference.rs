use super::{auth, backend, response, settings, AppHandle, Method, Reply, Uuid, Value};
use serde_json::json;

pub(super) struct Inference<'a> {
    pub id: Option<&'a str>,
    pub model: &'a str,
    task_mode: Option<&'a str>,
    scene: Option<&'a str>,
    scenario: Option<&'a str>,
    input: Input<'a>,
}

enum Input<'a> {
    Asr {
        audio: &'a str,
        source: Option<&'a str>,
        batch: Option<bool>,
    },
    Mt {
        text: Option<&'a str>,
        image: Option<&'a str>,
        source: Option<&'a str>,
        target: Option<&'a str>,
        glossary: &'a Value,
        skip_unsupported_glossary: bool,
        max_concurrency: u64,
    },
    Tts {
        text: Option<&'a str>,
        voice: Option<&'a str>,
        target: Option<&'a str>,
        audio: Option<&'a str>,
        conditioning: &'a Value,
        controls: &'a Value,
        output: &'a Value,
    },
    Llm(&'a Value),
    Ocr(&'a Value),
}

impl<'a> Inference<'a> {
    pub fn parse(payload: &'a Value) -> Result<Self, String> {
        let kind = payload["kind"].as_str().ok_or("invalidConfiguration")?;
        let model = payload["model"].as_str().ok_or("modelNotReady")?;
        let optional_text = |key: &str| match &payload[key] {
            Value::Null => Ok(None),
            Value::String(value) => Ok(Some(value.as_str())),
            _ => Err("invalidConfiguration"),
        };
        let input = match kind {
            "asr" => Input::Asr {
                audio: payload["audio"].as_str().ok_or("invalidAudio")?,
                source: optional_text("source")?,
                batch: payload["batch"].as_bool(),
            },
            "mt" => Input::Mt {
                text: optional_text("text")?,
                image: optional_text("image")?,
                source: optional_text("source")?,
                target: optional_text("target")?,
                glossary: &payload["glossary"],
                skip_unsupported_glossary: payload["skipUnsupportedGlossary"] == true,
                max_concurrency: payload["maxConcurrency"].as_u64().unwrap_or(1),
            },
            "tts" => Input::Tts {
                text: optional_text("text")?,
                voice: optional_text("voice")?,
                target: optional_text("target")?,
                audio: optional_text("audio")?,
                conditioning: &payload["conditioning"],
                controls: &payload["controls"],
                output: &payload["output"],
            },
            "llm" => Input::Llm(&payload["body"]),
            "ocr" => Input::Ocr(&payload["input"]),
            _ => return Err("invalidConfiguration".into()),
        };
        Ok(Self {
            id: payload["id"].as_str(),
            model,
            task_mode: payload["taskMode"].as_str(),
            scene: payload["textScene"].as_str(),
            scenario: payload["scenario"].as_str(),
            input,
        })
    }

    pub fn kind(&self) -> &'static str {
        match self.input {
            Input::Asr { .. } => "asr",
            Input::Mt { .. } => "mt",
            Input::Tts { .. } => "tts",
            Input::Llm(_) => "llm",
            Input::Ocr(_) => "ocr",
        }
    }
}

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

pub(super) async fn execute(app: &AppHandle, request: &Inference<'_>, inspect: bool) -> Reply {
    let kind = request.kind();
    let binding = request.model;
    match request.input {
        Input::Ocr(input) => return super::ocr::infer(app, binding, input, false).await,
        Input::Llm(body) => return crate::language::chat(app, binding, body.clone(), None).await,
        _ => (),
    }
    let id = request
        .id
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
    if let Input::Asr { audio, source, .. } = request.input {
        if matches!(
            model.split(':').next(),
            Some("whisper-api" | "mimo-stt-api" | "doubao-asr")
        ) {
            return super::asr::transcribe(app, binding, audio, source).await;
        }
    }
    if model.is_empty() || model.contains(':') {
        return Err("modelNotReady".into());
    }
    let mut post = backend(app, Method::POST, "gateway/infer").await?;
    let mut data = json!({"id":id,"model":model,"kind":if inspect && kind=="tts"{"tts-voices"}else{kind},
        "task_mode":request.task_mode.unwrap_or("offline"),"max_concurrency":1});
    let saved = settings(app);
    match request.input {
        Input::Asr {
            audio,
            source,
            batch,
        } => {
            if matches!(model, "aliyun" | "minimax" | "deepseek") {
                post = post.headers(crate::gateway::asr_headers(app, model)?);
            }
            data["audio"] = if audio.starts_with("data:") {
                json!(audio)
            } else {
                json!(format!("data:audio/wav;base64,{audio}"))
            };
            data["scene"] = json!(match request.scene {
                Some(scene @ ("recording" | "voice-input" | "voice-translate" | "none")) => scene,
                _ if request.scenario == Some("video") => "video",
                _ if request.scenario == Some("meeting") => "meeting",
                _ => "tool",
            });
            data["source"] = json!(source);
            data["batch"] = json!(batch);
        }
        Input::Mt {
            text,
            image,
            source,
            target,
            glossary,
            skip_unsupported_glossary,
            max_concurrency,
        } => {
            if request.scene == Some("game:offline") && request.task_mode == Some("offline") {
                let default_limit = if binding.starts_with("resource:") {
                    1
                } else {
                    10
                };
                let configured = saved["modelGateway"]["concurrency"]["mt"]
                    .as_u64()
                    .filter(|limit| *limit > 0)
                    .unwrap_or(default_limit);
                data["max_concurrency"] = json!(max_concurrency.clamp(1, configured));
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
            data["scene"] = json!(match request.scene {
                Some(scene @ ("recording" | "voice-input" | "screen" | "comic:text")) => scene,
                Some("voice-translate") => "voice-input",
                Some("game:offline") => "game:text",
                _ => match request.scenario {
                    Some(scene @ ("video" | "meeting" | "document")) => scene,
                    Some("game") => "game:text",
                    _ => "general",
                },
            });
            data["source"] = json!(source);
            data["target"] = json!(target);
            data["text"] = json!(text);
            data["image"] = json!(image);
            data["glossary"] = glossary.clone();
            if skip_unsupported_glossary {
                data["skip_unsupported_glossary"] = json!(true)
            }
        }
        Input::Tts {
            text,
            voice,
            target,
            audio,
            conditioning,
            controls,
            output,
        } => {
            if model == "mimo-v2.5-tts" {
                post = post.header("x-nola-tts-key", auth::get(app, "mimo-tts")?)
            }
            if !inspect {
                data["schema_version"] = json!(1);
                data["response_format"] = json!(if output["format"] == "mp3" {
                    "mp3"
                } else {
                    "wav"
                });
                if conditioning["kind"] == "reference-audio" {
                    data["reference_audio"] = json!(audio);
                }
                data["text"] = json!(text);
                data["voice"] = json!(voice);
                data["target"] = json!(target);
                data["conditioning"] = conditioning.clone();
                data["controls"] = controls.clone();
                data["output"] = output.clone();
            }
        }
        Input::Ocr(_) | Input::Llm(_) => unreachable!(),
    }
    data.as_object_mut()
        .expect("inference payload")
        .retain(|_, value| !value.is_null());
    response(post.json(&data)).await
}
