use crate::{
    auth,
    engine::{backend, response},
    realtime::relay,
    settings, stores, Desktop, Reply,
};
use reqwest::Method;
use serde_json::{json, Value};
use std::{sync::LazyLock, time::Duration};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::Mutex;
use uuid::Uuid;

#[derive(Default)]
struct Meeting {
    capture: Option<tokio::sync::RwLockWriteGuard<'static, ()>>,
    id: String,
    surface: String,
    mode: Value,
    snapshot: Value,
    record: Option<String>,
    speech: Option<(String, relay::Relay)>,
    ack: [u64; 2],
    missing: bool,
    archive_warned: bool,
}
static CURRENT: LazyLock<Mutex<Meeting>> = LazyLock::new(Default::default);

pub fn active() -> bool {
    CURRENT
        .try_lock()
        .map_or(true, |state| state.capture.is_some())
}

pub(crate) fn headers(
    app: &AppHandle,
    mut req: reqwest::RequestBuilder,
    pipeline: &Value,
    translation_binding: Option<&str>,
) -> Result<reqwest::RequestBuilder, String> {
    if pipeline["kind"] == "s2s" {
        let model = pipeline["s2s_model"]
            .as_str()
            .ok_or("invalidConfiguration")?;
        return crate::gateway::s2s_headers(app, req, model);
    }
    let saved = settings(app);
    if let Some(model @ ("aliyun" | "minimax" | "deepseek")) = pipeline["asr_model"].as_str() {
        req = req.headers(crate::gateway::asr_headers(app, model)?);
    }
    if let Some(model) = pipeline["tts_model"]
        .as_str()
        .filter(|v| v.starts_with("mimo-v2.5-tts"))
    {
        req = req
            .header("x-nola-tts-key", auth::get(app, "mimo-tts")?)
            .header("x-nola-tts-model", model);
        if let Some(endpoint) = saved["modelWorkspace"]["connections"]
            .as_array()
            .and_then(|items| {
                items
                    .iter()
                    .find(|item| item["service"] == "mimo" && item["capability"] == "TTS")
            })
            .and_then(|item| item["endpoint"].as_str())
            .filter(|s| !s.is_empty())
        {
            req = req.header("x-nola-tts-endpoint", endpoint);
        }
    }
    for (field, prefix) in [
        ("translation_model", "provider"),
        ("fallback_translation_model", "fallback"),
    ] {
        let Some(model) = pipeline[field].as_str() else {
            continue;
        };
        let mt = &saved["translation"];
        let options = match model {
            "custom-mt" if prefix == "provider" => {
                let binding = translation_binding
                    .or_else(|| {
                        saved["modelGateway"]["mtModel"]
                            .as_str()
                            .filter(|s| !s.is_empty())
                    })
                    .or_else(|| saved["modelPolicy"]["defaults"]["mt"].as_str())
                    .and_then(|v| v.strip_prefix("mt-custom:"))
                    .unwrap_or("");
                let (profile, token) = auth::profile(app, binding)?;
                if !token.is_empty() {
                    req = req.header("x-nola-provider-key", token)
                }
                profile
            }
            "custom-mt" => {
                req = req.header("x-nola-fallback-key", auth::get(app, "fallback-cloud")?);
                let value = &mt["fallback"];
                json!({"endpoint":value["cloudEndpoint"],"apiFormat":value["cloudApiFormat"],"model":value["cloudModel"]})
            }
            "mymemory" => json!({"endpoint":mt["mymemoryEndpoint"],"email":mt["mymemoryEmail"]}),
            _ => mt["providerOverrides"][model].clone(),
        };
        for (key, name) in [
            ("model", "model"),
            ("endpoint", "endpoint"),
            ("email", "email"),
            ("apiFormat", "api-format"),
            ("apiService", "api-service"),
            ("apiVersion", "api-version"),
            ("reasoningEffort", "reasoning-effort"),
            ("maxOutputTokens", "max-output-tokens"),
            ("contextWindow", "context-window"),
        ] {
            if let Some(value) = options[key].as_str().filter(|s| !s.is_empty()) {
                req = req.header(format!("x-nola-{prefix}-{name}"), value)
            } else if let Some(value) = options[key].as_u64() {
                req = req.header(format!("x-nola-{prefix}-{name}"), value)
            }
        }
    }
    Ok(req)
}

impl Meeting {
    fn publish(&mut self, app: &AppHandle, value: Value) -> Value {
        if self.snapshot != value {
            self.snapshot = value;
            let _ = app.emit("meeting-mode:changed", [&self.snapshot]);
        }
        self.snapshot.clone()
    }
    fn finish(&mut self, app: &AppHandle, interrupted: bool) {
        if let Some((lease, _)) = self.speech.take() {
            let _ = app.emit_to("main", "realtime:meeting-release", lease);
        }
        if let Some(id) = self.record.take() {
            if let Err(e) = stores::finish(
                &app.state::<Desktop>().root,
                &id,
                interrupted || self.missing,
            ) {
                eprintln!("meeting archive: {e}");
                crate::realtime::warn_archive(app, &mut self.archive_warned);
            }
        }
        self.id.clear();
        self.capture.take();
    }
    fn apply(&mut self, app: &AppHandle, result: Value) -> Reply {
        if result["meeting_id"] != self.id {
            return Err("meeting.notFound".into());
        }
        if let Some(id) = &self.record {
            for (index, dir) in ["uplink", "downlink"].iter().enumerate() {
                let group = &result["archive"][*dir];
                self.missing |= group["missing"] == true;
                let mut write_failed = false;
                if let Some(rows) = group["entries"].as_array() {
                    for row in rows {
                        let seq = row["seq"].as_u64().ok_or("invalidArchive")?;
                        if seq > self.ack[index] {
                            if let Err(error) =
                                stores::record(&app.state::<Desktop>().root, id, &row["row"])
                            {
                                eprintln!("meeting archive: {error}");
                                write_failed = true;
                                break;
                            }
                            self.ack[index] = seq;
                        }
                    }
                }
                if write_failed || self.missing {
                    crate::realtime::warn_archive(app, &mut self.archive_warned);
                }
                if write_failed {
                    // Keep the failed entry unacknowledged so the next poll can retry it.
                    self.missing |= result["state"] != "running";
                } else {
                    self.ack[index] = self.ack[index].max(group["cursor"].as_u64().unwrap_or(0));
                }
            }
        }
        let state = match result["state"].as_str() {
            Some("closed") => "idle",
            Some("preparing") => "starting",
            Some("running") => "running",
            _ => "failed",
        };
        let caption_scope = if self.mode["uplinkEnabled"] == false {
            "downlink"
        } else if self.mode["downlinkEnabled"] == false {
            "uplink"
        } else {
            self.mode["captionScope"].as_str().unwrap_or("downlink")
        };
        let captions_enabled = self.surface == "game" || self.mode["captionsEnabled"].as_bool() != Some(false);
        let mut next = json!({"state":state,"meetingId":self.id,"surface":self.surface,"captionScope":caption_scope,"captionsEnabled":captions_enabled,
            "passthroughActive":result["passthrough_active"]==true,"paused":result["paused"]==true,"segments":result["segments"],
            "uplinkClockMs":result["uplinkClockMs"],"downlinkClockMs":result["downlinkClockMs"]});
        if let Some(id) = &self.record {
            next["recordId"] = json!(id)
        }
        for dir in ["uplink", "downlink"] {
            let t = &result["telemetry"][dir];
            if t.is_object() {
                next["telemetry"][dir] = json!({"inputPeak":t["input_peak"],"inputAgeMs":t["input_age_ms"],
                "sourceText":t["source_text"],"translatedText":t["translated_text"],"playback":t["playback"]})
            }
        }
        let error = &result["last_error"];
        if error.is_object() {
            let mut notice = json!({"key":error["message_key"]});
            if let Some(direction) = error["safe_details"]["direction"].as_str() {
                notice["direction"] = json!(direction);
            }
            if let Some(code) = crate::engine::inference_error_code(error) {
                notice["code"] = json!(code);
            }
            if state == "running" && (error["scope"] == "task" || error["scope"] == "consumer") {
                next["taskFailure"] = notice;
            } else {
                next["error"] = notice;
            }
        }
        if matches!(state, "idle" | "failed") {
            self.finish(app, state == "failed")
        }
        Ok(self.publish(app, next))
    }
    async fn request(&mut self, app: &AppHandle, method: Method, body: Value) -> Reply {
        let path = format!(
            "meetings/{}?uplink_ack={}&downlink_ack={}",
            self.id, self.ack[0], self.ack[1]
        );
        let mut req = backend(app, method.clone(), &path)
            .await?
            .timeout(Duration::from_secs(match method {
                Method::DELETE => 60,
                Method::PATCH => 20,
                _ => 6,
            }));
        if !body.is_null() {
            req = req.json(&body)
        }
        let value = response(req).await?;
        self.apply(app, value)
    }
}

pub async fn end(app: &AppHandle) {
    let mut current = CURRENT.lock().await;
    if !current.id.is_empty() {
        let _ = current.request(app, Method::DELETE, Value::Null).await;
        current.finish(app, true)
    }
}

pub async fn handle(app: &AppHandle, ch: &str, args: &[Value]) -> Reply {
    let a = args.first().unwrap_or(&Value::Null);
    let b = args.get(1).unwrap_or(&Value::Null);
    if ch == "meeting-mode:capabilities" {
        return response(backend(app, Method::GET, "gateway/capabilities").await?).await;
    }
    let mut current = CURRENT.lock().await;
    match ch {
        "meeting-mode:snapshot" => {
            return Ok(if current.snapshot.is_null() {
                json!({"state":"idle","passthroughActive":false})
            } else {
                current.snapshot.clone()
            })
        }
        "meeting-mode:stop" | "meeting-mode:set-paused" => {
            let pause = ch == "meeting-mode:set-paused";
            let id = if pause { b } else { a };
            if current.id.is_empty() || (!id.is_null() && *id != current.id) {
                return Err("meeting.notFound".into());
            }
            if pause {
                return current
                    .request(app, Method::PATCH, json!({"paused":a}))
                    .await;
            }
            return current.request(app, Method::DELETE, Value::Null).await;
        }
        "meeting-mode:update" => {
            if current.id.is_empty()
                || args.get(2).and_then(Value::as_str) != Some(&current.id)
                || b != &current.surface
            {
                return Err("meeting.busy".into());
            }
            current.request(app, Method::DELETE, Value::Null).await?;
        }
        "meeting-mode:start" => (),
        _ => return Err("INVALID_ARGUMENT".into()),
    }
    let capture = crate::realtime::reserve_capture().ok_or("meeting.busy")?;
    let surface = b
        .as_str()
        .filter(|v| matches!(*v, "meeting" | "game"))
        .ok_or("INVALID_ARGUMENT")?;
    let routes = args.get(3).ok_or("meeting.modelConfiguration")?;
    let mut body = routes.clone();
    let up = &routes["uplink"];
    let down = &routes["downlink"];
    let first = if up.is_object() { up } else { down };
    if !first.is_object() || !body.is_object() {
        return Err("meeting.modelConfiguration".into());
    }
    let audio = |route: &Value| {
        route["required_outputs"]
            .as_array()
            .is_some_and(|v| v.contains(&json!("audio")))
    };
    let offline = surface == "meeting" && a["offline"] == true;
    let id = Uuid::new_v4().to_string();
    body["command_id"] = json!(id);
    body["paused"] = json!(false);
    body["offline"] = json!(offline);
    body["started_at_ms"] = json!(chrono::Utc::now().timestamp_millis());
    body["uplink_output_id"] = if audio(up) {
        a[if offline {
            "headphonesId"
        } else {
            "uplinkOutputId"
        }]
        .clone()
    } else {
        json!("")
    };
    body["downlink_output_id"] = if audio(down) {
        a["headphonesId"].clone()
    } else {
        json!("")
    };
    body["passthrough_key"] = if !offline && audio(up) && cfg!(windows) {
        a["passthroughKey"].clone()
    } else {
        json!("")
    };
    let req = backend(app, Method::POST, "meetings")
        .await?
        .header("x-nola-meeting-surface", surface)
        .timeout(Duration::from_secs(180));
    let mut req = headers(app, req, &first["pipeline"], None)?;
    let mut state = Meeting {
        capture: Some(capture),
        id: id.clone(),
        surface: surface.to_owned(),
        mode: a.clone(),
        ..Default::default()
    };
    if [up, down]
        .iter()
        .any(|route| route["pipeline"]["tts_model"] == "nola-provider-tts")
    {
        let lease = args
            .get(4)
            .and_then(Value::as_str)
            .and_then(|id| Uuid::parse_str(id).ok())
            .ok_or("meeting.modelConfiguration")?
            .to_string();
        let relay = relay::open(app.clone(), lease.clone(), &[up, down]).await?;
        req = relay.attach(req);
        state.speech = Some((lease, relay));
    }
    if surface == "meeting" && a["saveTranscript"] == true {
        let mut config = json!({"sourceLanguage":first["source_language"],"targetLanguages":first["target_languages"],"sourceKind":"conversation"});
        state.record = Some(stores::begin_session(
            &app.state::<Desktop>().root,
            &mut config,
        )?);
        req = req.header("x-nola-archive", "1");
    }
    state.publish(
        app,
        json!({"state":"starting","surface":surface,"passthroughActive":false}),
    );
    *current = state;
    let result = match response(req.json(&body)).await {
        Ok(value) => current.apply(app, value),
        Err(e) => {
            let _ = current.request(app, Method::DELETE, Value::Null).await;
            current.finish(app, true);
            Ok(current.publish(app,json!({"state":"failed","surface":surface,"passthroughActive":false,"error":{"key":e}})))
        }
    };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_millis(500)).await;
            let mut current = CURRENT.lock().await;
            if current.id != id {
                break;
            }
            if let Err(cause) = current.request(&app, Method::GET, Value::Null).await {
                if !matches!(cause.as_str(), "SESSION_NOT_FOUND" | "meeting.notFound") {
                    continue;
                }
                if current.record.is_some() {
                    crate::realtime::warn_archive(&app, &mut current.archive_warned);
                }
                current.finish(&app, true);
                let surface = current.surface.clone();
                current.publish(&app,json!({"state":"failed","surface":surface,"passthroughActive":false,"error":{"key":"meeting.backendUnavailable"}}));
                break;
            }
        }
    });
    result
}
