use super::*;
use crate::gateway::SpeechGrant;
use axum::{
    extract::DefaultBodyLimit,
    http::{header, HeaderMap, StatusCode},
    routing::post,
    Json, Router,
};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use std::sync::Arc;
use tokio::sync::watch;

pub(crate) struct Relay {
    url: String,
    token: String,
    task: tokio::task::AbortHandle,
    _lifetime: watch::Sender<()>,
}
impl Relay {
    pub(crate) fn attach(&self, req: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
        req.header("x-nola-tts-relay-url", &self.url)
            .header("x-nola-tts-relay-token", &self.token)
    }
}
impl Drop for Relay {
    fn drop(&mut self) {
        self.task.abort();
    }
}
pub(crate) async fn open(
    app: AppHandle,
    lease: String,
    routes: &[&Value],
) -> Result<Relay, String> {
    let mut bindings = HashMap::new();
    for route in routes {
        let pipeline = &route["pipeline"];
        if pipeline["tts_model"] != "nola-provider-tts" {
            continue;
        }
        let binding = pipeline["tts_snapshot"]["resolved_request"]["modelBinding"]
            .as_str()
            .filter(|value| value.starts_with("cloud:"))
            .ok_or("voiceModelMissing")?;
        for target in route["target_languages"]
            .as_array()
            .ok_or("voiceModelMissing")?
        {
            let target = target.as_str().ok_or("voiceModelMissing")?;
            bindings.insert(target.to_owned(), binding.to_owned());
        }
    }
    if bindings.is_empty() {
        return Err("voiceModelMissing".into());
    }
    let bindings = Arc::new(bindings);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(err)?;
    let url = format!("http://{}/synthesize", listener.local_addr().map_err(err)?);
    let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    let authorization = format!("Bearer {token}");
    let (lifetime, receiver) = watch::channel(());
    let router = Router::new()
        .route(
            "/synthesize",
            post(move |headers: HeaderMap, Json(body): Json<Value>| {
                let auth = authorization.clone();
                let app = app.clone();
                let lease = lease.clone();
                let bindings = Arc::clone(&bindings);
                let mut lifetime = receiver.clone();
                async move {
                    if headers
                        .get(header::AUTHORIZATION)
                        .and_then(|v| v.to_str().ok())
                        != Some(&auth)
                    {
                        return Err(StatusCode::FORBIDDEN);
                    }
                    let text = body["text"]
                        .as_str()
                        .filter(|s| !s.is_empty() && s.chars().count() <= 64000)
                        .ok_or(StatusCode::UNPROCESSABLE_ENTITY)?;
                    let language = body["language"]
                        .as_str()
                        .filter(|s| !s.is_empty() && s.len() <= 32)
                        .ok_or(StatusCode::UNPROCESSABLE_ENTITY)?;
                    let binding = bindings
                        .get(language)
                        .ok_or(StatusCode::UNPROCESSABLE_ENTITY)?;
                    // The Python synthesis operation already owns its model slot.
                    let grant = SpeechGrant::new(binding).map_err(|_| StatusCode::BAD_GATEWAY)?;
                    let payload = json!({"text":text,"language":language,"permit":grant.id()});
                    let args = [payload];
                    let data = tokio::select! {
                        biased;
                        _ = lifetime.changed() => return Err(StatusCode::BAD_GATEWAY),
                        result = request(&app, &lease, "synthesize", &args) => result.map_err(|_| StatusCode::BAD_GATEWAY)?,
                    };
                    let (kind, audio) = data
                        .as_str()
                        .and_then(|s| s.split_once(";base64,"))
                        .ok_or(StatusCode::BAD_GATEWAY)?;
                    let mime = match kind {
                        "data:audio/wav" => "audio/wav",
                        "data:audio/mpeg" | "data:audio/mp3" => "audio/mpeg",
                        "data:audio/ogg" => "audio/ogg",
                        _ => return Err(StatusCode::BAD_GATEWAY),
                    };
                    let bytes = BASE64.decode(audio).map_err(|_| StatusCode::BAD_GATEWAY)?;
                    if bytes.len() > 32 * 1024 * 1024 {
                        return Err(StatusCode::BAD_GATEWAY);
                    }
                    Ok((
                        [
                            (header::CONTENT_TYPE, mime),
                            (header::CACHE_CONTROL, "no-store"),
                        ],
                        bytes,
                    ))
                }
            }),
        )
        .layer(DefaultBodyLimit::max(300000));
    let task = tokio::spawn(async move {
        let _ = axum::serve(listener, router).await;
    })
    .abort_handle();
    Ok(Relay {
        url,
        token,
        task,
        _lifetime: lifetime,
    })
}
