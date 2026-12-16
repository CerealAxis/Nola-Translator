use super::*;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use futures_util::{SinkExt, StreamExt};
use tokio::sync::mpsc;
use tokio_tungstenite::{
    connect_async,
    tungstenite::{client::IntoClientRequest, Message},
};

pub(super) struct Socket {
    sender: mpsc::Sender<Message>,
}
pub(super) async fn handle(
    app: &AppHandle,
    channel: &str,
    lease: &str,
    a: &Value,
    b: &Value,
    c: &Value,
) -> Reply {
    let token = a
        .as_str()
        .filter(|v| Uuid::parse_str(v).is_ok())
        .ok_or(INVALID)?;
    if channel == "realtime:socket-close" {
        if let Some(s) = SESSIONS.lock().await.get_mut(lease) {
            s.sockets.remove(token);
        }
        return Ok(Value::Null);
    }
    if channel == "realtime:socket-send" {
        let tx = SESSIONS
            .lock()
            .await
            .get(lease)
            .and_then(|s| s.sockets.get(token))
            .ok_or(STALE)?
            .sender
            .clone();
        let value = b
            .as_str()
            .filter(|s| s.len() <= 4 * 1024 * 1024)
            .ok_or(INVALID)?;
        let packet = if *c == true {
            Message::binary(BASE64.decode(value).map_err(err)?)
        } else {
            Message::text(value.to_owned())
        };
        tx.send(packet).await.map_err(err)?;
        return Ok(Value::Null);
    }
    let path = b
        .as_str()
        .ok_or(INVALID)?
        .strip_prefix("/api/v2/sessions/")
        .ok_or(INVALID)?;
    let (session_id, kind) = path.split_once('/').ok_or(INVALID)?;
    let limit = match kind {
        "events" => 1024 * 1024,
        "audio" => 2 * 1024 * 1024 + 40,
        "input" => 16384,
        _ => return Err(INVALID.into()),
    };
    let (tx, mut rx) = mpsc::channel(64);
    {
        let mut sessions = SESSIONS.lock().await;
        let session = sessions
            .get_mut(lease)
            .filter(|s| s.id == session_id)
            .ok_or(STALE)?;
        if session.sockets.len() >= 8 || session.sockets.contains_key(token) {
            return Err(INVALID.into());
        }
        session
            .sockets
            .insert(token.to_owned(), Socket { sender: tx });
    }
    let request = engine::backend(app, Method::GET, &format!("sessions/{path}"))
        .await?
        .build()
        .map_err(err)?;
    let mut ws = request
        .url()
        .as_str()
        .replacen("http:", "ws:", 1)
        .into_client_request()
        .map_err(err)?;
    ws.headers_mut()
        .insert("Authorization", request.headers()["Authorization"].clone());
    let result = timeout(Duration::from_secs(10), connect_async(ws))
        .await
        .map_err(err)?
        .map_err(err)?;
    let (mut sink, mut input) = result.0.split();
    let token = token.to_owned();
    let lease = lease.to_owned();
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::select! {
                packet=rx.recv()=>{
                    let Some(packet)=packet else{break};
                    if sink.send(packet).await.is_err(){break}
                }
                packet=input.next()=>{
                    let Some(Ok(packet))=packet else{break};
                    if packet.len()>limit{break}
                    let data=match packet{
                        Message::Binary(bytes)=>json!([token,"binary",BASE64.encode(bytes)]),
                        Message::Text(text)=>json!([token,"text",text.as_str()]),
                        Message::Close(_)=>break,
                        Message::Ping(bytes)=>{if sink.send(Message::Pong(bytes)).await.is_err(){break}continue}
                        _=>continue
                    };
                    if app.emit_to("main","realtime:socket",data).is_err(){break}
                }
            }
        }
        let _ = sink.close().await;
        if let Some(s) = SESSIONS.lock().await.get_mut(&lease) {
            s.sockets.remove(&token);
        }
        let _ = app.emit_to("main", "realtime:socket", json!([token, "close", null]));
    });
    Ok(Value::Null)
}
