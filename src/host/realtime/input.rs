use super::{engine, err, socket, AppHandle, Duration, Mutex, Reply, INVALID, SESSIONS, STALE};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::sync::Arc;
use tokio::time::timeout;
use tokio_tungstenite::tungstenite::Message;
use uuid::Uuid;

pub(super) type Channel = Arc<Mutex<Option<Input>>>;
pub(super) struct Input {
    stream: socket::Stream,
    handle: u32,
    epoch: u32,
    rate: u32,
    sequence: u64,
    sample: u64,
}

impl Input {
    async fn open(app: &AppHandle, id: &str, epoch: u32, rate: u32) -> Result<Self, String> {
        let instance = engine::backend_instance(app).await?;
        let mut input = Self {
            stream: socket::connect(app, id, "input").await?,
            handle: (Uuid::new_v4().as_u128() as u32).max(1),
            epoch,
            rate,
            sequence: 0,
            sample: 0,
        };
        let frame = json!({"frame":"stream_open","stream_handle":input.handle,"epoch":epoch,
            "encoding":"pcm_s16le","channels":1,"sample_rate":rate});
        let ack = input.exchange(Message::text(frame.to_string())).await?;
        if ack["frame"] != "stream_opened" || ack["server_instance_id"] != instance {
            return Err("sessionInvalidStream".into());
        }
        Ok(input)
    }

    async fn exchange(&mut self, frame: Message) -> Reply {
        self.stream.send(frame).await.map_err(err)?;
        while let Some(message) = self.stream.next().await {
            match message.map_err(err)? {
                Message::Ping(_) | Message::Pong(_) => continue,
                Message::Text(text) if text.len() <= 16384 => {
                    let ack: Value = serde_json::from_str(&text).map_err(err)?;
                    if ack["epoch"] == self.epoch && ack["stream_handle"] == self.handle {
                        return Ok(ack);
                    }
                }
                _ => {}
            }
            return Err("sessionInvalidStream".into());
        }
        Err(STALE.into())
    }

    async fn push(&mut self, pcm: &[u8]) -> Result<(), String> {
        let samples = (pcm.len() / 2) as u32;
        if pcm.len() % 2 != 0 || samples == 0 || samples > self.rate / 5 {
            return Err(INVALID.into());
        }
        let through = self.sample.checked_add(u64::from(samples)).ok_or(INVALID)?;
        let mut packet = Vec::with_capacity(40 + pcm.len());
        packet.extend_from_slice(b"NOLA\x01\x01");
        packet.extend_from_slice(&40u16.to_le_bytes());
        packet.extend_from_slice(&self.handle.to_le_bytes());
        packet.extend_from_slice(&self.epoch.to_le_bytes());
        packet.extend_from_slice(&self.sequence.to_le_bytes());
        packet.extend_from_slice(&self.sample.to_le_bytes());
        packet.extend_from_slice(&samples.to_le_bytes());
        packet.extend_from_slice(&(pcm.len() as u32).to_le_bytes());
        packet.extend_from_slice(pcm);
        let ack = self.exchange(Message::binary(packet)).await?;
        if ack["frame"] != "audio_accepted"
            || ack["through_chunk_seq"] != self.sequence
            || ack["through_sample"] != through
        {
            return Err("sessionAudioOutOfOrder".into());
        }
        self.sequence += 1;
        self.sample = through;
        Ok(())
    }

    async fn close(mut self, eof: bool) -> Reply {
        let frame = json!({"frame":"stream_close","stream_handle":self.handle,"eof":eof});
        timeout(
            Duration::from_secs(2),
            self.stream.send(Message::text(frame.to_string())),
        )
        .await
        .map_err(err)?
        .map_err(err)?;
        Ok(Value::Null)
    }
}

pub(super) async fn reset(channel: &Channel) {
    if let Some(input) = channel.lock().await.take() {
        let _ = input.close(false).await;
    }
}

pub(super) async fn handle(app: &AppHandle, lease: &str, epoch: &Value, frame: &Value) -> Reply {
    let epoch = epoch
        .as_u64()
        .and_then(|v| u32::try_from(v).ok())
        .ok_or(INVALID)?;
    let (id, channel) = {
        let sessions = SESSIONS.lock().await;
        let session = sessions.get(lease).filter(|s| s.active).ok_or(STALE)?;
        (session.id.clone(), session.input.clone().ok_or(INVALID)?)
    };
    let mut slot = channel.lock().await;
    let rate = if frame.is_null() {
        slot.as_ref().map_or(16000, |input| input.rate)
    } else {
        frame["sampleRate"]
            .as_u64()
            .filter(|v| (8000..=192000).contains(v))
            .ok_or(INVALID)? as u32
    };
    let pcm = if frame.is_null() {
        None
    } else {
        let data = frame["pcmBase64"]
            .as_str()
            .filter(|s| s.len() <= 102400)
            .ok_or(INVALID)?;
        Some(BASE64.decode(data).map_err(|_| INVALID)?)
    };
    let mut input = match slot.take() {
        Some(input) if input.epoch == epoch && input.rate == rate => input,
        Some(input) => {
            *slot = Some(input);
            return Err("sessionInvalidStream".into());
        }
        None => timeout(Duration::from_secs(10), Input::open(app, &id, epoch, rate))
            .await
            .map_err(err)??,
    };
    let Some(pcm) = pcm else {
        return input.close(true).await;
    };
    timeout(Duration::from_secs(2), input.push(&pcm))
        .await
        .map_err(err)??;
    *slot = Some(input);
    Ok(Value::Null)
}
