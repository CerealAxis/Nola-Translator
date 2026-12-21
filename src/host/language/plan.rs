use super::*;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use ring::{
    rand::{SecureRandom, SystemRandom},
    signature,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri_plugin_opener::OpenerExt;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    time::timeout,
};

const ISSUER: &str = "https://auth.openai.com";
const RESOURCE: &str = "https://api.openai.com/v1";
const SCOPE: &str = "chatgpt.tokens.use.direct";
const INVALID: &str = "CHATGPT_IDENTITY_INVALID";
const REQUIRED: &str = "CHATGPT_SIGN_IN_REQUIRED";
const FAILED: &str = "CHATGPT_SIGN_IN_FAILED";
const PENDING: &str = "CHATGPT_SIGN_IN_PENDING";
const WAIT: Duration = Duration::from_secs(20);
type Fields = HashMap<String, String>;
static SIGNING: LazyLock<Mutex<HashMap<String, Option<oneshot::Sender<()>>>>> =
    LazyLock::new(Default::default);
static UPDATES: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Session {
    client_id: String,
    subject: String,
    name: String,
    email: String,
    access_token: String,
    refresh_token: String,
    id_token: String,
    expires_at: i64,
    scopes: String,
}

#[derive(Deserialize)]
struct Tokens {
    access_token: String,
    refresh_token: Option<String>,
    id_token: Option<String>,
    expires_in: f64,
    scope: Option<String>,
}

fn valid_id(id: &str) -> bool {
    id.strip_prefix("provider_").is_some_and(|s| {
        s.len() == 24
            && s.bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    })
}
fn valid_client(id: &str) -> bool {
    id.strip_prefix("oaiapp_").is_some_and(|s| {
        !s.is_empty()
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
    })
}
fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

impl Session {
    fn load(app: &AppHandle, id: &str) -> Result<Option<Self>, String> {
        if !valid_id(id) {
            return Err("invalidConfiguration".into());
        }
        let raw = auth::get(app, &format!("plan:account:{id}"))?;
        Ok(serde_json::from_str::<Self>(&raw)
            .ok()
            .filter(|session| valid_client(&session.client_id)))
    }
    fn load_for_sign_in(app: &AppHandle, id: &str) -> Result<Option<Self>, String> {
        match Self::load(app, id) {
            Err(error) if error == "CREDENTIAL_DECRYPT_FAILED" => Ok(None),
            result => result,
        }
    }
    fn save(&self, app: &AppHandle, id: &str) -> Result<(), String> {
        let value = serde_json::to_string(self).map_err(|_| FAILED)?;
        auth::access(app, &format!("plan:account:{id}"), Some(&value))?;
        Ok(())
    }
    fn authorized(&self) -> bool {
        !self.access_token.is_empty() && self.scopes.split_whitespace().any(|s| s == SCOPE)
    }
    fn clear(&mut self) {
        self.access_token.clear();
        self.refresh_token.clear();
        self.id_token.clear();
        self.scopes.clear();
        self.expires_at = 0;
    }
    fn account(&self) -> Value {
        if self.access_token.is_empty() {
            return json!({});
        }
        json!({"account":{"name":self.name,"email":self.email,"authorized":self.authorized()}})
    }
}

pub fn plan_presence(app: &AppHandle, key: &str) -> Option<bool> {
    let id = key.strip_prefix("cloud-model:")?;
    let saved = crate::settings(app);
    let item = saved["modelWorkspace"]["connections"]
        .as_array()?
        .iter()
        .find(|item| item["id"] == id)?;
    if item["service"] != "chatgpt-plan" {
        return None;
    }
    Some(
        Session::load(app, id)
            .ok()
            .flatten()
            .is_some_and(|s| s.authorized()),
    )
}

fn nonce() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    SystemRandom::new().fill(&mut bytes).map_err(|_| FAILED)?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

async fn post(
    app: &AppHandle,
    action: &str,
    fields: &[(&str, &str)],
) -> Result<reqwest::Response, String> {
    app.state::<Desktop>()
        .client
        .post(format!("{ISSUER}/api/accounts/oauth/{action}"))
        .form(fields)
        .timeout(WAIT)
        .send()
        .await
        .map_err(|_| "NETWORK_UNAVAILABLE".into())
}
async fn tokens(reply: reqwest::Response, code: &str) -> Result<Tokens, String> {
    if !reply.status().is_success() {
        return Err(code.into());
    }
    let result = reply.json::<Tokens>().await.map_err(|_| code)?;
    if result.access_token.is_empty()
        || result.expires_in <= 0.0
        || result.expires_in > i32::MAX as f64
    {
        return Err(code.into());
    }
    Ok(result)
}

fn decode(s: &str) -> Result<Vec<u8>, String> {
    URL_SAFE_NO_PAD.decode(s).map_err(|_| INVALID.into())
}
async fn verified_identity(app: &AppHandle, token: &str, client: &str, nonce: &str) -> Reply {
    let parts = token.split('.').collect::<Vec<_>>();
    let [header, claims, sig] = parts.as_slice() else {
        return Err(INVALID.into());
    };
    let meta: Value = serde_json::from_slice(&decode(header)?).map_err(|_| INVALID)?;
    if meta["alg"] != "RS256" || !meta["kid"].is_string() {
        return Err(INVALID.into());
    }
    let keys = app
        .state::<Desktop>()
        .client
        .get(format!("{ISSUER}/.well-known/jwks.json"))
        .timeout(WAIT)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|_| INVALID)?
        .json::<Value>()
        .await
        .map_err(|_| INVALID)?;
    let key = keys["keys"]
        .as_array()
        .ok_or(INVALID)?
        .iter()
        .find(|k| k["kid"] == meta["kid"] && k["kty"] == "RSA")
        .ok_or(INVALID)?;
    let public = signature::RsaPublicKeyComponents {
        n: decode(key["n"].as_str().ok_or(INVALID)?)?,
        e: decode(key["e"].as_str().ok_or(INVALID)?)?,
    };
    public
        .verify(
            &signature::RSA_PKCS1_2048_8192_SHA256,
            format!("{header}.{claims}").as_bytes(),
            &decode(sig)?,
        )
        .map_err(|_| INVALID)?;
    let value: Value = serde_json::from_slice(&decode(claims)?).map_err(|_| INVALID)?;
    let audiences = value["aud"].as_array();
    if value["iss"] != ISSUER
        || value["nonce"] != nonce
        || value["sub"].as_str().is_none_or(str::is_empty)
        || value["exp"].as_i64().is_none_or(|exp| exp <= now() / 1000)
        || !(value["aud"] == client
            || audiences.is_some_and(|items| items.iter().any(|a| a == client)))
        || ((value.get("azp").is_some() || audiences.is_some_and(|a| a.len() > 1))
            && value["azp"] != client)
    {
        return Err(INVALID.into());
    }
    Ok(value)
}

async fn callback(listener: TcpListener, host: &str, state: &str) -> Result<Fields, String> {
    loop {
        let (mut socket, _) = listener.accept().await.map_err(|_| FAILED)?;
        let mut data = Vec::new();
        let read = async {
            let mut chunk = [0; 2048];
            while data.len() < 32768 {
                let count = socket.read(&mut chunk).await.ok()?;
                if count == 0 {
                    return None;
                }
                data.extend_from_slice(&chunk[..count]);
                if data.windows(4).any(|v| v == b"\r\n\r\n") {
                    break;
                }
            }
            let mut lines = std::str::from_utf8(&data).ok()?.split("\r\n");
            let query = lines
                .next()?
                .strip_prefix("GET /auth/callback?")?
                .split_once(" HTTP/")?
                .0;
            let valid = lines
                .take_while(|s| !s.is_empty())
                .filter_map(|s| s.split_once(':'))
                .any(|(k, v)| k.eq_ignore_ascii_case("host") && v.trim() == host);
            if !valid {
                return None;
            }
            let params = url::form_urlencoded::parse(query.as_bytes())
                .into_owned()
                .collect::<Fields>();
            (params.get("state")?.as_str() == state).then_some(params)
        };
        if let Ok(Some(fields)) = timeout(Duration::from_secs(3), read).await {
            let _=socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\nReturn to Nola Translator to continue.").await;
            return Ok(fields);
        }
        let _ = socket
            .write_all(b"HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n")
            .await;
    }
}

async fn authorize(app: &AppHandle, id: &str) -> Reply {
    let (old, host) = {
        let _guard = UPDATES.lock().await;
        let mut host = match auth::get(app, "plan:host-id") {
            Err(error) if error == "CREDENTIAL_DECRYPT_FAILED" => String::new(),
            result => result?,
        };
        if host.is_empty() {
            host = format!("urn:uuid:{}", Uuid::new_v4());
            auth::access(app, "plan:host-id", Some(&host))?;
        }
        (Session::load_for_sign_in(app, id)?, host)
    };
    let listener = TcpListener::bind("127.0.0.1:0").await.map_err(|_| FAILED)?;
    let addr = listener.local_addr().map_err(|_| FAILED)?.to_string();
    let redirect = format!("http://{addr}/auth/callback");
    let state = nonce()?;
    let verifier = nonce()?;
    let expected = nonce()?;
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let mut login =
        url::Url::parse("https://auth.openai.com/api/accounts/authorize").map_err(|_| FAILED)?;
    login.query_pairs_mut().extend_pairs([
        (
            "client_id",
            old.as_ref()
                .map(|s| s.client_id.as_str())
                .unwrap_or("dynamic_agent_client"),
        ),
        ("ext_agent_host_id", &host),
        ("response_type", "code"),
        ("resource", RESOURCE),
        ("redirect_uri", &redirect),
        ("state", &state),
        ("nonce", &expected),
        (
            "scope",
            "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
        ),
        ("code_challenge_method", "S256"),
        ("code_challenge", &challenge),
    ]);
    if let Some(session) = &old {
        if !session.id_token.is_empty() {
            login
                .query_pairs_mut()
                .append_pair("id_token_hint", &session.id_token);
        }
        if !session.authorized() {
            login.query_pairs_mut().append_pair("prompt", "consent");
        }
    } else {
        login
            .query_pairs_mut()
            .append_pair("agent_name_hint", "Nola Translator");
    }
    app.opener()
        .open_url(login.as_str(), None::<&str>)
        .map_err(|_| FAILED)?;
    let fields = callback(listener, &addr, &state).await?;
    if fields.contains_key("error") {
        return Err("CHATGPT_SIGN_IN_DENIED".into());
    }
    let client = fields
        .get("client_id")
        .or_else(|| old.as_ref().map(|s| &s.client_id))
        .filter(|id| valid_client(id) && old.as_ref().is_none_or(|s| &s.client_id == *id))
        .ok_or("CHATGPT_SIGN_IN_INCOMPLETE")?;
    let code = fields
        .get("code")
        .filter(|s| !s.is_empty())
        .ok_or("CHATGPT_SIGN_IN_INCOMPLETE")?;
    let reply = post(
        app,
        "token",
        &[
            ("client_id", client),
            ("grant_type", "authorization_code"),
            ("code", code),
            ("code_verifier", &verifier),
            ("redirect_uri", &redirect),
            ("resource", RESOURCE),
        ],
    )
    .await?;
    let tokens = tokens(reply, FAILED).await?;
    let identity = tokens.id_token.ok_or(INVALID)?;
    let claims = verified_identity(app, &identity, client, &expected).await?;
    if old.as_ref().is_some_and(|s| s.subject != claims["sub"]) {
        return Err("CHATGPT_IDENTITY_CHANGED".into());
    }
    let session = Session {
        client_id: client.clone(),
        subject: claims["sub"].as_str().ok_or(INVALID)?.into(),
        name: claims["name"].as_str().unwrap_or_default().into(),
        email: claims["email"].as_str().unwrap_or_default().into(),
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token.unwrap_or_default(),
        id_token: identity,
        scopes: tokens.scope.unwrap_or_default(),
        expires_at: now() + (tokens.expires_in * 1000.) as i64,
    };
    let _guard = UPDATES.lock().await;
    if !SIGNING.lock().unwrap().get(id).is_some_and(Option::is_some) {
        return Err("CHATGPT_SIGN_IN_CANCELLED".into());
    }
    session.save(app, id)?;
    Ok(session.account())
}

async fn token(app: &AppHandle, id: &str) -> Result<String, String> {
    let _guard = UPDATES.lock().await;
    let mut session = Session::load(app, id)?
        .filter(|s| !s.access_token.is_empty())
        .ok_or(REQUIRED)?;
    if session.expires_at <= now() + 60000 {
        if SIGNING.lock().unwrap().contains_key(id) {
            return Err(PENDING.into());
        }
        if session.refresh_token.is_empty() {
            return Err(REQUIRED.into());
        }
        let reply = post(
            app,
            "token",
            &[
                ("grant_type", "refresh_token"),
                ("client_id", &session.client_id),
                ("refresh_token", &session.refresh_token),
                ("resource", RESOURCE),
            ],
        )
        .await?;
        if matches!(reply.status().as_u16(), 400 | 401) {
            session.clear();
            session.save(app, id)?;
            return Err(REQUIRED.into());
        }
        let next = tokens(reply, "CHATGPT_REFRESH_FAILED").await?;
        session.access_token = next.access_token;
        if let Some(refresh) = next.refresh_token {
            session.refresh_token = refresh;
        }
        if let Some(scopes) = next.scope {
            session.scopes = scopes;
        }
        session.expires_at = now() + (next.expires_in * 1000.) as i64;
        session.save(app, id)?;
    }
    if !session.authorized() {
        return Err("CHATGPT_PLAN_PERMISSION_REQUIRED".into());
    }
    Ok(session.access_token)
}

pub(super) async fn responses(
    app: &AppHandle,
    id: &str,
    mut body: Value,
) -> Result<reqwest::RequestBuilder, String> {
    let unsupported = "CHATGPT_PLAN_UNSUPPORTED_REQUEST";
    let params = body.as_object_mut().ok_or(unsupported)?;
    for field in [
        "background",
        "conversation",
        "max_output_tokens",
        "max_tool_calls",
        "metadata",
        "moderation",
        "multi_agent",
        "previous_response_id",
        "prompt",
        "prompt_cache_retention",
        "safety_identifier",
        "temperature",
        "top_logprobs",
        "top_p",
        "truncation",
        "user",
    ] {
        params.remove(field);
    }
    for item in body["input"].as_array_mut().ok_or(unsupported)? {
        if item["role"] == "system" {
            item["role"] = json!("developer");
        }
    }
    body["store"] = json!(false);
    body["stream"] = json!(true);
    Ok(app
        .state::<Desktop>()
        .client
        .post(format!("{RESOURCE}/responses"))
        .bearer_auth(token(app, id).await?)
        .json(&body))
}

pub(super) async fn handle(app: &AppHandle, input: &Value) -> Reply {
    let id = input["sourceId"]
        .as_str()
        .filter(|s| valid_id(s))
        .ok_or("invalidConfiguration")?;
    let action = input["action"].as_str().ok_or("invalidConfiguration")?;
    match action {
        "status" => Ok(Session::load_for_sign_in(app, id)?
            .map(|s| s.account())
            .unwrap_or(json!({}))),
        "sign-in" => {
            let (tx, rx) = oneshot::channel();
            {
                let mut signing = SIGNING.lock().unwrap();
                if signing.contains_key(id) {
                    return Err(PENDING.into());
                }
                signing.insert(id.to_string(), Some(tx));
            }
            let result = tokio::select! {
                r=timeout(Duration::from_secs(300),authorize(app,id))=>r.unwrap_or_else(|_|Err("CHATGPT_SIGN_IN_TIMEOUT".into())),
                _=rx=>Err("CHATGPT_SIGN_IN_CANCELLED".into()),
            };
            SIGNING.lock().unwrap().remove(id);
            result
        }
        "cancel" | "disconnect" => {
            if let Some(tx) = SIGNING.lock().unwrap().get_mut(id).and_then(Option::take) {
                let _ = tx.send(());
            }
            if action == "cancel" {
                return Ok(json!({}));
            }
            let _guard = UPDATES.lock().await;
            let mut confirmed = true;
            if let Some(mut session) = Session::load(app, id)? {
                confirmed = if session.refresh_token.is_empty() {
                    session.access_token.is_empty()
                } else {
                    post(
                        app,
                        "revoke",
                        &[
                            ("client_id", &session.client_id),
                            ("token_type_hint", "refresh_token"),
                            ("token", &session.refresh_token),
                        ],
                    )
                    .await
                    .is_ok_and(|res| res.status().is_success())
                };
                session.clear();
                session.save(app, id)?;
            }
            Ok(json!({"revocationConfirmed":confirmed}))
        }
        "models" => {
            let response = app
                .state::<Desktop>()
                .client
                .get(format!("{RESOURCE}/models"))
                .bearer_auth(token(app, id).await?)
                .timeout(WAIT)
                .send()
                .await
                .map_err(|_| "NETWORK_UNAVAILABLE")?;
            if response.status().as_u16() == 401 {
                return Err(REQUIRED.into());
            }
            let data = response
                .error_for_status()
                .map_err(|_| "CHATGPT_MODEL_LIST_FAILED")?
                .json::<Value>()
                .await
                .map_err(|_| "CHATGPT_MODEL_LIST_FAILED")?;
            let mut models = vec![];
            for item in data["models"]
                .as_array()
                .ok_or("CHATGPT_MODEL_LIST_FAILED")?
            {
                if item["visibility"] != "list" {
                    continue;
                }
                let mut model = json!({"id":item["slug"],"name":item["display_name"]});
                for (source, target, min) in [
                    ("context_window", "contextWindow", 256),
                    ("max_output_tokens", "maxOutputTokens", 1),
                ] {
                    if let Some(n) = item[source]
                        .as_u64()
                        .filter(|n| (min..=10_000_000).contains(n))
                    {
                        model[target] = json!(n);
                    }
                }
                models.push(model);
            }
            Ok(json!({"models":models}))
        }
        _ => Err("invalidConfiguration".into()),
    }
}
