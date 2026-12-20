use super::{auth, backend, response, settings, AppHandle, Method, Reply, Value};
use base64::{engine::general_purpose::STANDARD, Engine};
use regex::Regex;
use reqwest::multipart;
use serde_json::json;
use std::{io::Cursor, sync::LazyLock, time::Duration};

const ENDPOINT: &str = "https://api.deepseek.com/v1/tools/ocr";
const INVALID: &str = "CLOUD_MODEL_INVALID_RESPONSE";

fn key(app: &AppHandle, binding: &str, probe: bool) -> Result<String, String> {
    let id = binding
        .strip_prefix("cloud:deepseek-ocr:")
        .filter(|id| crate::valid_id(id))
        .ok_or("ocrMissing")?;
    let saved = settings(app);
    let gateway = &saved["modelGateway"];
    let selected = gateway["ocrModel"]
        .as_str()
        .filter(|v| !v.is_empty())
        .or_else(|| saved["modelPolicy"]["defaults"]["ocr"].as_str());
    if !probe && (gateway["ocr"] != true || selected != Some(binding)) {
        return Err("ocrMissing".into());
    }
    let source = saved["modelWorkspace"]["connections"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|row| {
            row["id"] == id
                && row["service"] == "deepseek-ocr"
                && row["capability"] == "OCR"
                && row["endpoint"] == ENDPOINT
                && row["models"][0]["id"] == "deepseek-ocr"
        })
        .ok_or("ocrMissing")?;
    if !probe
        && (source["models"][0]["enabled"] != true
            || saved["modelPolicy"]["enabled"][format!("ocr:{binding}")] == false)
    {
        return Err("ocrMissing".into());
    }
    let key = auth::get(app, &format!("cloud-model:{id}"))?;
    if key.trim().is_empty() {
        return Err("CLOUD_MODEL_KEY_REQUIRED".into());
    }
    Ok(key)
}

pub(super) async fn lifecycle(app: &AppHandle, model: &str, load: bool) -> Reply {
    if let Some(id) = model.strip_prefix("resource:") {
        let path = if load {
            "screen/ocr/load"
        } else {
            "screen/ocr/release"
        };
        return response(
            backend(app, Method::POST, path)
                .await?
                .query(&[("resource_id", id)]),
        )
        .await;
    }
    if load {
        key(app, model, false)?;
    }
    Ok(Value::Null)
}

pub(super) async fn infer(app: &AppHandle, model: &str, input: &Value, probe: bool) -> Reply {
    if let Some(id) = model.strip_prefix("resource:").filter(|_| !probe) {
        return response(
            backend(app, Method::POST, "screen/ocr")
                .await?
                .query(&[("resource_id", id)])
                .json(input),
        )
        .await;
    }
    let token = key(app, model, probe)?;
    let encoded = input["image"]
        .as_str()
        .and_then(|s| s.strip_prefix("data:image/png;base64,"))
        .filter(|s| s.len() <= if probe { 128 * 1024 } else { 64 * 1024 * 1024 })
        .ok_or("invalidImage")?;
    let bytes = STANDARD.decode(encoded).map_err(|_| "invalidImage")?;
    let (width, height) =
        xcap::image::ImageReader::with_format(Cursor::new(&bytes), xcap::image::ImageFormat::Png)
            .into_dimensions()
            .map_err(|_| "invalidImage")?;
    let file = multipart::Part::bytes(bytes)
        .file_name("image.png")
        .mime_str("image/png")
        .map_err(|_| "invalidImage")?;
    static HTTP: LazyLock<Result<reqwest::Client, reqwest::Error>> = LazyLock::new(|| {
        reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .build()
    });
    let result = HTTP
        .as_ref()
        .map_err(|_| "NETWORK_UNAVAILABLE")?
        .post(ENDPOINT)
        .bearer_auth(token)
        .multipart(
            multipart::Form::new()
                .text("purpose", "text_recognition")
                .part("file", file),
        )
        .timeout(Duration::from_secs(185))
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                "REQUEST_TIMEOUT"
            } else {
                "NETWORK_UNAVAILABLE"
            }
        })?;
    if !result.status().is_success() {
        return Err(crate::language::http_error(result.status().as_u16(), true).into());
    }
    let data: Value = result.json().await.map_err(|_| INVALID)?;
    let output = parse(&data, width, height)?;
    if probe && output["blocks"].as_array().is_none_or(Vec::is_empty) {
        return Err(INVALID.into());
    }
    Ok(output)
}

fn parse(data: &Value, width: u32, height: u32) -> Reply {
    if !data["error"].is_null() {
        return Err(match data["error"]["code"].as_str() {
            Some("gateway_timeout_error") => "REQUEST_TIMEOUT",
            _ => "CLOUD_MODEL_PROVIDER_UNAVAILABLE",
        }
        .into());
    }
    let page = &data["pages"][0];
    if page["finish_reason"] != "stop" {
        return Err(INVALID.into());
    }
    let text = page["text"].as_str().ok_or(INVALID)?.trim();
    // DeepSeek returns full-width delimiters and coordinates normalized to 0..1000.
    static REGION: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
            r"(?s)<[｜|]ref[｜|]>(.*?)<[｜|]/ref[｜|]>\s*<[｜|]box[｜|]>(.*?)<[｜|]/box[｜|]>",
        )
        .unwrap()
    });
    let mut blocks = Vec::new();
    let mut push = |s: &str, [left, top, right, bottom]: [f64; 4]| {
        let x = |n: f64| (n.clamp(0., 1000.) * f64::from(width) / 1000.).round();
        let y = |n: f64| (n.clamp(0., 1000.) * f64::from(height) / 1000.).round();
        let (l, t, r, b) = (x(left), y(top), x(right), y(bottom));
        if !s.trim().is_empty() && r > l && b > t {
            blocks.push(
                json!({"id":blocks.len().to_string(), "text":s.trim(), "confidence":1.0,
                "quad":[[l,t],[r,t],[r,b],[l,b]]}),
            );
        }
    };
    if text.contains("<｜ref｜>") || text.contains("<|ref|>") {
        for region in REGION.captures_iter(text) {
            let boxes: Vec<[f64; 4]> = serde_json::from_str(&region[2]).map_err(|_| INVALID)?;
            for bounds in boxes {
                push(&region[1], bounds);
            }
        }
        if blocks.is_empty() && !text.is_empty() {
            return Err(INVALID.into());
        }
    } else {
        push(text, [0., 0., 1000., 1000.]);
    }
    Ok(json!({"width":width, "height":height, "blocks":blocks}))
}
