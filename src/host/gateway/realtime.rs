use super::*;
use axum::extract::ws::{Message, WebSocket};
use base64::engine::general_purpose::STANDARD;
use futures_util::{SinkExt, StreamExt};
use reqwest::header::{HeaderMap, HeaderValue};
use tokio_tungstenite::{
    connect_async,
    tungstenite::{client::IntoClientRequest, Message as Frame},
    MaybeTlsStream, WebSocketStream,
};

pub(crate) type Channel = WebSocketStream<MaybeTlsStream<tokio::net::TcpStream>>;
type Result<T = ()> = std::result::Result<T, &'static str>;
const DISCONNECTED: &str = "Realtime recognition disconnected";
const INVALID: &str = "Invalid realtime request";

pub(crate) fn asr_headers(app: &AppHandle, model: &str) -> std::result::Result<HeaderMap, String> {
    let options: &[(&str, &str)] = match model {
        "aliyun" => &[
            ("aliyunModel", "x-nola-asr-model"),
            ("aliyunRegion", "x-nola-asr-region"),
            ("aliyunWorkspaceId", "x-nola-asr-workspace"),
            ("aliyunAsrEndpoint", "x-nola-asr-endpoint"),
        ],
        "minimax" => &[
            ("minimaxModel", "x-nola-asr-model"),
            ("minimaxEndpoint", "x-nola-asr-endpoint"),
        ],
        "deepseek" => &[],
        _ => return Err("invalidConfiguration".into()),
    };
    let key = auth::get(app, &format!("{model}-asr"))?;
    if key.is_empty() {
        return Err("CLOUD_RECOGNITION_CREDENTIAL_MISSING".into());
    }
    let mut token = HeaderValue::from_str(&key).map_err(|_| "invalidConfiguration")?;
    token.set_sensitive(true);
    let mut headers = HeaderMap::new();
    headers.insert("x-nola-asr-key", token);
    let recognition = &settings(app)["recognition"];
    for &(field, header) in options {
        if let Some(value) = recognition[field].as_str().filter(|s| !s.is_empty()) {
            headers.insert(header, value.parse().map_err(|_| "invalidConfiguration")?);
        }
    }
    Ok(headers)
}

pub(crate) async fn open(app: &AppHandle, binding: &str) -> Result<Channel> {
    let model = binding
        .strip_prefix("resource:")
        .or_else(|| binding.strip_prefix("cloud:"))
        .ok_or(INVALID)?;
    let mut req = backend(app, Method::GET, "gateway/asr-stream")
        .await
        .map_err(|_| DISCONNECTED)?
        .query(&[("model", model)])
        .build()
        .map_err(|_| DISCONNECTED)?;
    req.url_mut().set_scheme("ws").map_err(|_| DISCONNECTED)?;
    let mut request = req
        .url()
        .as_str()
        .into_client_request()
        .map_err(|_| DISCONNECTED)?;
    request.headers_mut().extend(req.headers().clone());
    if matches!(model, "aliyun" | "minimax" | "deepseek") {
        request
            .headers_mut()
            .extend(asr_headers(app, model).map_err(|_| DISCONNECTED)?);
    }
    tokio::time::timeout(Duration::from_secs(10), connect_async(request))
        .await
        .map_err(|_| DISCONNECTED)?
        .map(|(s, _)| s)
        .map_err(|_| DISCONNECTED)
}

async fn send(client: &mut WebSocket, mut event: Value) -> Result {
    event["event_id"] = json!(format!("event_{}", Uuid::new_v4()));
    client
        .send(Message::Text(event.to_string().into()))
        .await
        .map_err(|_| DISCONNECTED)
}

async fn request(channel: &mut Channel, client: &mut WebSocket, payload: Value) -> Result {
    channel
        .send(Frame::Text(payload.to_string().into()))
        .await
        .map_err(|_| DISCONNECTED)?;
    while let Some(frame) = channel.next().await {
        match frame.map_err(|_| DISCONNECTED)? {
            Frame::Text(text) => {
                let mut message: Value = serde_json::from_str(&text).map_err(|_| DISCONNECTED)?;
                if message["ack"] == payload["op"] {
                    return Ok(());
                }
                if message["event"].is_object() {
                    send(client, message["event"].take()).await?
                } else {
                    return Err(DISCONNECTED);
                }
            }
            Frame::Close(_) => break,
            _ => (),
        }
    }
    Err(DISCONNECTED)
}

fn update(session: &mut Value, fields: &Value) -> Result {
    if fields
        .get("input_audio_format")
        .is_some_and(|v| v != "pcm16" && v != "pcm")
        || fields.get("sample_rate").is_some_and(|v| v != 16000)
    {
        return Err(INVALID);
    }
    if let Some(model) = fields.get("model") {
        session["model"] = model.clone();
    }
    if let Some(lang) = fields["input_audio_transcription"].get("language") {
        if lang.as_str().is_none_or(|s| s.is_empty() || s.len() > 32) {
            return Err(INVALID);
        }
        session["input_audio_transcription"]["language"] = lang.clone();
    }
    if let Some(vad) = fields.get("turn_detection") {
        if vad.is_null() {
            session["turn_detection"] = Value::Null;
        } else if vad["type"] == "server_vad" {
            let silence = vad
                .get("silence_duration_ms")
                .map_or(Some(800), Value::as_u64)
                .filter(|n| (300..=2000).contains(n))
                .ok_or(INVALID)?;
            session["turn_detection"] = json!({"type":"server_vad","silence_duration_ms":silence});
        } else {
            return Err(INVALID);
        }
    }
    Ok(())
}

async fn stream(
    app: &AppHandle,
    client: &mut WebSocket,
    binding: &str,
    query: HashMap<String, String>,
) -> Result {
    let mut session = json!({"id":Uuid::new_v4(),"object":"realtime.session","input_audio_format":"pcm16",
        "sample_rate":16000,"input_audio_transcription":{"language":"auto"},
        "turn_detection":{"type":"server_vad","silence_duration_ms":800}});
    if let Some(model) = query.get("model") {
        session["model"] = json!(model);
    }
    send(client, json!({"type":"session.created","session":session})).await?;
    let mut channel = None;
    let mut entry = None;
    while let Some(frame) = client.recv().await {
        let text = match frame.map_err(|_| DISCONNECTED)? {
            Message::Close(_) => break,
            Message::Text(text) => text,
            Message::Binary(_) => return Err(INVALID),
            _ => continue,
        };
        let message: Value = serde_json::from_str(&text).map_err(|_| INVALID)?;
        let event = message["type"].as_str().ok_or(INVALID)?;
        if event == "session.update" {
            if channel.is_some() {
                return Err(INVALID);
            }
            update(&mut session, &message["session"])?;
        }
        if channel.is_none() {
            if session["model"].as_str().is_some_and(|s| {
                !matches!(s, "nola-asr" | "asr" | "")
                    && s != binding
                    && format!("resource:{s}") != binding
            }) {
                return Err("Model not exposed");
            }
            entry = Some(Request::begin(app, "asr", binding).ok_or("Too many active requests")?);
            let mut conn = open(app, binding).await?;
            request(&mut conn,client,json!({"op":"session.open","language":session["input_audio_transcription"]["language"],
                "silenceMs":session["turn_detection"]["silence_duration_ms"].as_u64().unwrap_or(800),
                "manual":session["turn_detection"].is_null(),"maxSegmentMs":settings(app)["recognition"]["max_segment_ms"].as_u64().unwrap_or(10000)})).await?;
            channel = Some(conn);
        }
        let conn = channel.as_mut().ok_or(DISCONNECTED)?;
        match event {
            "session.update" => {
                send(client, json!({"type":"session.updated","session":session})).await?
            }
            "input_audio_buffer.append" => {
                let audio = message["audio"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .ok_or(INVALID)?;
                if STANDARD.decode(audio).map_err(|_| INVALID)?.len() % 2 != 0 {
                    return Err(INVALID);
                }
                request(conn, client, json!({"op":"session.append","audio":audio})).await?;
            }
            "input_audio_buffer.commit" => {
                request(conn, client, json!({"op":"session.commit"})).await?;
                send(client, json!({"type":"input_audio_buffer.committed"})).await?;
            }
            "session.finish" => {
                request(conn, client, json!({"op":"session.finish"})).await?;
                if let Some(job) = entry.as_mut() {
                    job.status = "completed";
                }
                send(client, json!({"type":"session.finished","session":session})).await?;
                break;
            }
            _ => return Err(INVALID),
        }
    }
    Ok(())
}

pub(super) async fn run(
    app: AppHandle,
    mut client: WebSocket,
    binding: String,
    query: HashMap<String, String>,
    mut shutdown: watch::Receiver<()>,
) {
    {
        let mut g = current();
        let active = g.snapshot["connections"].as_u64().unwrap_or(0);
        if active >= 8 {
            return;
        }
        g.snapshot["connections"] = json!(active + 1);
        g.emit(&app);
    }
    tokio::select! {
        _=shutdown.changed()=>(),
        result=stream(&app,&mut client,&binding,query)=>{
            if let Err(message)=result{
                let code=if message==DISCONNECTED{"network_unavailable"}else{"invalid_request"};
                let _=send(&mut client,json!({"type":"error","error":{"type":code,"code":code,"message":message}})).await;
            }
        }
    }
    let _ = client.send(Message::Close(None)).await;
    let mut g = current();
    g.snapshot["connections"] = json!(g.snapshot["connections"]
        .as_u64()
        .unwrap_or(0)
        .saturating_sub(1));
    g.emit(&app);
}
