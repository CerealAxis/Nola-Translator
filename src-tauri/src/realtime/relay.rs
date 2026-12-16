use super::*;
use axum::{
    extract::DefaultBodyLimit,
    http::{header, HeaderMap, StatusCode},
    routing::post,
    Json, Router,
};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};

pub(crate) struct Relay {
    url: String,
    token: String,
    task: tokio::task::AbortHandle,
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
pub(crate) async fn open(app: AppHandle, lease: String) -> Result<Relay, String> {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(err)?;
    let url = format!("http://{}/synthesize", listener.local_addr().map_err(err)?);
    let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    let authorization = format!("Bearer {token}");
    let router = Router::new()
        .route(
            "/synthesize",
            post(move |headers: HeaderMap, Json(body): Json<Value>| {
                let auth = authorization.clone();
                let app = app.clone();
                let lease = lease.clone();
                async move {
                    if headers
                        .get(header::AUTHORIZATION)
                        .and_then(|v| v.to_str().ok())
                        != Some(&auth)
                    {
                        return Err(StatusCode::FORBIDDEN);
                    }
                    if !body["text"]
                        .as_str()
                        .is_some_and(|s| !s.is_empty() && s.chars().count() <= 64000)
                        || !body["language"]
                            .as_str()
                            .is_some_and(|s| !s.is_empty() && s.len() <= 32)
                    {
                        return Err(StatusCode::UNPROCESSABLE_ENTITY);
                    }
                    let data = request(&app, &lease, "synthesize", &[body])
                        .await
                        .map_err(|_| StatusCode::BAD_GATEWAY)?;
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
    Ok(Relay { url, token, task })
}
