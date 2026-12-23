use crate::{settings, Desktop};
use serde_json::{json, Value};
use std::{
    sync::LazyLock,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};
use tokio::sync::Mutex;

static REGION: Mutex<Option<(Instant, Option<bool>)>> = Mutex::const_new(None);
static MIRRORS: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../shared/download-mirrors.json")).expect("download mirrors")
});

pub(crate) async fn mainland_china(app: &AppHandle) -> Option<bool> {
    let mut cached = REGION.lock().await;
    if let Some((when, value)) = *cached {
        let ttl = if value.is_some() { 300 } else { 30 };
        if when.elapsed() < Duration::from_secs(ttl) {
            return value;
        }
    }
    let region = async {
        let trace = app
            .state::<Desktop>()
            .client
            .get("https://www.cloudflare.com/cdn-cgi/trace")
            .timeout(Duration::from_millis(2500))
            .send()
            .await
            .ok()?
            .error_for_status()
            .ok()?
            .text()
            .await
            .ok()?;
        let location = trace.lines().find_map(|line| line.strip_prefix("loc="))?;
        (location.len() == 2
            && location.bytes().all(|byte| byte.is_ascii_uppercase())
            && location != "XX")
            .then_some(location == "CN")
    }
    .await;
    *cached = Some((Instant::now(), region));
    region
}

pub(crate) fn nodes(kind: &str) -> impl Iterator<Item = &'static str> {
    MIRRORS[kind]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
}

pub(crate) fn pypi_mirrors(network: &Value, region: Option<bool>) -> Vec<&str> {
    let selected = network["pypiMirrorUrl"].as_str().unwrap_or("auto");
    match selected {
        "auto" if region != Some(false) && network["usePypiMirror"] != false => {
            nodes("pypi").collect()
        }
        url if url.starts_with("https://") => vec![url],
        _ => Vec::new(),
    }
}

pub(crate) async fn engine_settings(app: &AppHandle) -> Value {
    let mut network = settings(app)["network"].clone();
    if !network.is_object() {
        network = json!({});
    }
    let region = mainland_china(app).await;
    network["useHuggingFaceMirror"] =
        json!(network["useHuggingFaceMirror"] != false && region != Some(false));
    network["downloadRegionUnknown"] = json!(region.is_none());
    network["pypiDownloadMirrors"] = json!(pypi_mirrors(&network, region));
    network
}
