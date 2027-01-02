use super::catalog::Entry;
use super::*;
use futures_util::{stream, StreamExt};
use reqwest::{header, StatusCode};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};

pub(super) async fn digest(path: &Path) -> Result<Value> {
    let mut file = tokio::fs::File::open(path).await.map_err(err)?;
    let mut buf = vec![0u8; 1024 * 1024];
    let mut hasher = Sha256::new();
    let mut size = 0u64;
    loop {
        let n = file.read(&mut buf).await.map_err(err)?;
        if n == 0 {
            break;
        }
        size += n as u64;
        hasher.update(&buf[..n]);
    }
    Ok(
        json!({"name":path.file_name().and_then(|p|p.to_str()),"bytes":size,"sha256":format!("{:x}",hasher.finalize())}),
    )
}

fn mirror_urls(url: &str, settings: &Value, region: Option<bool>) -> (Vec<String>, bool) {
    use crate::download_network::{nodes, pypi_mirrors};

    if let Some(leaf) = url
        .strip_prefix("https://download-r2.pytorch.org/whl/")
        .or_else(|| url.strip_prefix("https://download.pytorch.org/whl/"))
    {
        let selection = settings["pytorchWheelMirrorUrl"].as_str().unwrap_or("auto");
        (
            nodes("pytorch")
                .filter(|host| selection == *host || (selection == "auto" && region != Some(false)))
                .map(|host| format!("{host}{leaf}"))
                .collect(),
            selection == "auto" && region != Some(false),
        )
    } else if url.starts_with("https://github.com/") && settings["useGithubAccelerate"] != false {
        match settings["githubAccelerateUrl"].as_str().unwrap_or("auto") {
            "auto" if region != Some(false) => (
                nodes("github")
                    .take(6)
                    .map(|proxy| format!("{proxy}{url}"))
                    .collect(),
                true,
            ),
            proxy if proxy.starts_with("https://") => (
                vec![format!("{}/{url}", proxy.trim_end_matches('/'))],
                false,
            ),
            _ => (Vec::new(), false),
        }
    } else if let Some(leaf) = url.strip_prefix("https://files.pythonhosted.org/packages/") {
        (
            pypi_mirrors(settings, region)
                .iter()
                .map(|index| {
                    let base = index.trim_end_matches('/').trim_end_matches("/simple");
                    format!("{base}/packages/{leaf}")
                })
                .collect(),
            region != Some(false) && settings["pypiMirrorUrl"].as_str().unwrap_or("auto") == "auto",
        )
    } else {
        (Vec::new(), false)
    }
}

#[cfg(test)]
mod download_tests {
    use super::*;

    #[test]
    fn auto_mirrors_depend_on_region_and_explicit_settings_win() {
        let github = "https://github.com/owner/repo/releases/download/v1/archive.zip";
        let torch = "https://download-r2.pytorch.org/whl/cpu/torch.whl";
        let pypi = "https://files.pythonhosted.org/packages/ab/cd/crispasr.whl";
        let cable = "https://download.vb-audio.com/Download_CABLE/VBCABLE_Driver_Pack46.zip";
        let auto = json!({});

        assert!(mirror_urls(github, &auto, Some(true)).0[0].ends_with(github));
        assert!(
            mirror_urls(torch, &auto, Some(true)).0[0].starts_with("https://mirror.sjtu.edu.cn/")
        );
        assert_eq!(
            mirror_urls(pypi, &auto, Some(true)).0[0],
            "https://mirrors.aliyun.com/pypi/packages/ab/cd/crispasr.whl"
        );
        for url in [github, torch, pypi] {
            assert!(mirror_urls(url, &auto, Some(false)).0.is_empty());
            assert!(mirror_urls(url, &auto, None).1);
        }
        let manual = json!({"pypiMirrorUrl":"https://pypi.tuna.tsinghua.edu.cn/simple/",
            "pytorchWheelMirrorUrl":"off","githubAccelerateUrl":"off"});
        assert!(mirror_urls(pypi, &manual, Some(false)).0[0]
            .starts_with("https://pypi.tuna.tsinghua.edu.cn/"));
        assert!(mirror_urls(torch, &manual, Some(true)).0.is_empty());
        assert!(mirror_urls(github, &manual, Some(true)).0.is_empty());
        assert_eq!(mirror_urls(cable, &auto, Some(true)), (Vec::new(), false));
    }

    #[tokio::test]
    async fn bad_mirror_download_falls_back_and_checks_the_official_bytes() {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            for (path, content) in [("/mirror", "bad"), ("/official", "zip")] {
                let (mut stream, _) = listener.accept().await.unwrap();
                let mut headers = Vec::new();
                while !headers.ends_with(b"\r\n\r\n") {
                    headers.push(stream.read_u8().await.unwrap());
                }
                assert!(headers.starts_with(format!("GET {path} HTTP/1.1\r\n").as_bytes()));
                let response = format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: 3\r\nConnection: close\r\n\r\n{content}"
                );
                stream.write_all(response.as_bytes()).await.unwrap();
            }
        });
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("archive.zip");
        let part = json!({"name":"archive.zip","bytes":3,"sha256":format!("{:x}", Sha256::digest(b"zip"))});
        let client = reqwest::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(3))
            .build()
            .unwrap();
        download_from_sources(
            &client,
            vec![
                format!("http://{address}/mirror"),
                format!("http://{address}/official"),
            ],
            &path,
            &part,
            |_, _, _, _| {},
            |_| {},
        )
        .await
        .unwrap();
        assert_eq!(std::fs::read(path).unwrap(), b"zip");
        server.await.unwrap();
    }

    #[tokio::test]
    async fn a_failed_range_probe_does_not_prevent_a_full_download() {
        use axum::{body::Bytes, routing::get, Router};

        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .unwrap();
        let url = format!("http://{}/archive", listener.local_addr().unwrap());
        let size = 4 * RANGE_BYTES;
        let data = Bytes::from(vec![1; size as usize]);
        let part = json!({
            "name":"archive","bytes":size,"sha256":format!("{:x}", Sha256::digest(&data))
        });
        let route = get(move |headers: header::HeaderMap| async move {
            if headers.contains_key(header::RANGE) {
                Err(StatusCode::NOT_ACCEPTABLE)
            } else {
                Ok(data)
            }
        });
        let router = Router::new().route("/archive", route);
        let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let folder = tempfile::tempdir().unwrap();
        let client = reqwest::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(10))
            .build()
            .unwrap();
        let sources = reachable_mirrors(&client, vec![url.clone()], size).await;
        assert_eq!(sources, [url]);
        let path = folder.path().join("archive");
        download_from_sources(&client, sources, &path, &part, |_, _, _, _| {}, |_| {})
            .await
            .unwrap();
        assert_eq!(digest(&path).await.unwrap(), part);
        server.abort();
    }

    #[tokio::test]
    async fn a_truncated_range_is_retried_before_switching_to_a_full_download() {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .unwrap();
        let url = format!("http://{}/archive", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            for body in ["z", "zip"] {
                let (mut stream, _) = listener.accept().await.unwrap();
                let mut request = Vec::new();
                while !request.ends_with(b"\r\n\r\n") {
                    request.push(stream.read_u8().await.unwrap());
                }
                let response = format!(
                    "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes 0-2/3\r\n\
                     Content-Length: 3\r\nConnection: close\r\n\r\n{body}"
                );
                stream.write_all(response.as_bytes()).await.unwrap();
            }
        });
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        assert_eq!(range(&client, &url, 0, 2, 3).await.unwrap().unwrap(), b"zip");
        server.await.unwrap();
    }

    #[tokio::test]
    async fn vendor_download_uses_the_configured_runtime_proxy() {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .unwrap();
        let settings = json!({"proxyForRuntimeDownload":true,
            "proxyUrl":format!("http://{}", listener.local_addr().unwrap())});
        let proxy = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut request = Vec::new();
            while !request.ends_with(b"\r\n\r\n") {
                request.push(stream.read_u8().await.unwrap());
            }
            stream
                .write_all(b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n")
                .await
                .unwrap();
            request
        });
        let result = download_client(&settings)
            .unwrap()
            .get("https://download.vb-audio.com/Download_CABLE/VBCABLE_Driver_Pack46.zip")
            .timeout(Duration::from_secs(3))
            .send()
            .await;
        assert!(result.is_err());
        let request = tokio::time::timeout(Duration::from_secs(3), proxy)
            .await
            .unwrap()
            .unwrap();
        assert!(request.starts_with(b"CONNECT download.vb-audio.com:443 HTTP/1.1\r\n"));
    }
}

async fn urls(
    app: &AppHandle,
    client: &reqwest::Client,
    url: &str,
    settings: &Value,
    bytes: u64,
) -> Vec<String> {
    let (mut mirrors, mut probe) = mirror_urls(url, settings, None);
    if probe && !mirrors.is_empty() {
        let region = crate::download_network::mainland_china(app).await;
        (mirrors, probe) = mirror_urls(url, settings, region);
    }
    if probe {
        mirrors = reachable_mirrors(client, mirrors, bytes).await;
    }
    mirrors.push(url.into());
    mirrors
}

const PROBE_TIMEOUT: Duration = Duration::from_secs(8);

async fn range_probe(client: &reqwest::Client, url: &str) -> Option<reqwest::Response> {
    client
        .get(url)
        .header(header::RANGE, "bytes=0-0")
        .timeout(PROBE_TIMEOUT)
        .send()
        .await
        .ok()
}

fn supports_ranges(response: &reqwest::Response, bytes: u64) -> bool {
    response.status() == StatusCode::PARTIAL_CONTENT
        && content_range(response) == Some(format!("bytes 0-0/{bytes}").as_str())
}

async fn reachable_mirrors(
    client: &reqwest::Client,
    mirrors: Vec<String>,
    bytes: u64,
) -> Vec<String> {
    let mut checks: stream::FuturesUnordered<_> = mirrors
        .into_iter()
        .map(|candidate| async move {
            let mut response = range_probe(client, &candidate).await?;
            if rejects_range(response.status()) {
                response = client.get(&candidate).send().await.ok()?;
            }
            let matches_size = supports_ranges(&response, bytes)
                || (response.status() == StatusCode::OK
                    && response.content_length().is_none_or(|size| size == bytes));
            if !matches_size
                || response
                    .headers()
                    .get(header::CONTENT_TYPE)
                    .and_then(|value| value.to_str().ok())
                    .is_some_and(|value| value.starts_with("text/html"))
                || response.chunk().await.ok()?.is_none()
            {
                return None;
            }
            Some(candidate)
        })
        .collect();
    // Allow a slower first response without making a fast mirror wait for stalled peers.
    let started = tokio::time::Instant::now();
    let mut reachable = Vec::new();
    loop {
        let budget = if reachable.is_empty() {
            PROBE_TIMEOUT
        } else {
            Duration::from_secs(4)
        };
        let deadline = started + budget;
        let Ok(Some(result)) = tokio::time::timeout_at(deadline, checks.next()).await else {
            break;
        };
        reachable.extend(result);
    }
    reachable
}

const RANGE_BYTES: u64 = 8 * 1024 * 1024;

fn content_range(response: &reqwest::Response) -> Option<&str> {
    response.headers().get(header::CONTENT_RANGE)?.to_str().ok()
}

fn rejects_range(status: StatusCode) -> bool {
    matches!(
        status,
        StatusCode::BAD_REQUEST
            | StatusCode::FORBIDDEN
            | StatusCode::METHOD_NOT_ALLOWED
            | StatusCode::NOT_ACCEPTABLE
            | StatusCode::RANGE_NOT_SATISFIABLE
    )
}

async fn retry_transfer<T, F>(mut request: impl FnMut() -> F) -> reqwest::Result<T>
where
    F: std::future::Future<Output = reqwest::Result<T>>,
{
    for delay in [400, 1200] {
        match request().await {
            Err(error)
                if error.is_timeout()
                    || error.is_connect()
                    || error.is_body()
                    || error.is_request()
                    // reqwest reports an incomplete response frame as a decode error.
                    || error.is_decode()
                    || error.status().is_some_and(|status| {
                        status.is_server_error()
                            || matches!(
                                status,
                                StatusCode::REQUEST_TIMEOUT | StatusCode::TOO_MANY_REQUESTS
                            )
                    }) =>
            {
                tokio::time::sleep(Duration::from_millis(delay)).await;
            }
            result => return result,
        }
    }
    request().await
}

async fn range(
    client: &reqwest::Client,
    url: &str,
    start: u64,
    end: u64,
    total: u64,
) -> reqwest::Result<Option<Vec<u8>>> {
    let requested = format!("bytes={start}-{end}");
    let expected = format!("bytes {start}-{end}/{total}");
    let length = (end - start + 1) as usize;
    retry_transfer(|| async {
        let mut response = client.get(url)
            .header(header::RANGE, requested.as_str())
            .send().await?;
        if response.status() == StatusCode::OK || rejects_range(response.status()) {
            return Ok(None);
        }
        response.error_for_status_ref()?;
        if response.status() != StatusCode::PARTIAL_CONTENT
            || content_range(&response) != Some(expected.as_str()) {
            return Ok(None);
        }
        let mut data = Vec::with_capacity(length);
        while let Some(chunk) = response.chunk().await? {
            if data.len() + chunk.len() > length {
                return Ok(None);
            }
            data.extend_from_slice(&chunk);
        }
        Ok((data.len() == length).then_some(data))
    }).await
}

async fn download(
    client: &reqwest::Client,
    url: &str,
    path: &Path,
    part: &Value,
    mut report: impl FnMut(&str, u64, u64, &str),
) -> Result<()> {
    let bytes = part["bytes"].as_u64().ok_or("invalidPackage")?;
    let name = part["name"].as_str().unwrap_or_default();
    report("download", 0, bytes, name);
    let parallel = bytes >= 4 * RANGE_BYTES
        && range_probe(client, url)
            .await
            .is_some_and(|response| supports_ranges(&response, bytes));
    let mut file = tokio::fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(path)
        .await
        .map_err(err)?;
    let mut hash = Sha256::new();
    let mut size = 0;
    if parallel {
        let mut chunks = stream::iter((0..bytes.div_ceil(RANGE_BYTES)).map(|index| {
            let start = index * RANGE_BYTES;
            range(client, url, start, (start + RANGE_BYTES).min(bytes) - 1, bytes)
        })).buffered(4);
        while let Some(Ok(Some(chunk))) = chunks.next().await {
            file.write_all(&chunk).await.map_err(err)?;
            hash.update(&chunk);
            size += chunk.len() as u64;
            report("download", size, bytes, name);
        }
    }
    let mut incomplete = None;
    for attempt in 0..=2 {
        if bytes != 0 && size == bytes {
            break;
        }
        let offset = size;
        let mut response = retry_transfer(|| async {
            let mut request = client.get(url);
            if offset != 0 {
                request = request.header(header::RANGE, format!("bytes={offset}-"));
            }
            let response = request.send().await?;
            if offset == 0 || !rejects_range(response.status()) {
                response.error_for_status_ref()?;
            }
            Ok(response)
        }).await.map_err(err)?;
        let remaining = bytes - offset;
        let expected = format!("bytes {offset}-{}/{bytes}", bytes.saturating_sub(1));
        let resumed = offset > 0 && response.status() == StatusCode::PARTIAL_CONTENT
            && content_range(&response) == Some(expected.as_str());
        if offset != 0 && !resumed {
            file.set_len(0).await.map_err(err)?;
            file.rewind().await.map_err(err)?;
            hash = Sha256::new();
            size = 0;
            report("download", size, bytes, name);
            if response.status() != StatusCode::OK {
                continue;
            }
        }
        let expected_bytes = if resumed { remaining } else { bytes };
        if (!resumed && response.status() != StatusCode::OK)
            || response.content_length().is_some_and(|n| n != expected_bytes) {
            return Err("checksumMismatch".into());
        }
        let mut transfer_error = None;
        loop {
            match response.chunk().await {
                Ok(Some(chunk)) => {
                    size += chunk.len() as u64;
                    if size > bytes {
                        return Err("checksumMismatch".into());
                    }
                    file.write_all(&chunk).await.map_err(err)?;
                    hash.update(&chunk);
                    report("download", size, bytes, name);
                }
                Ok(None) => break,
                Err(error) => {
                    transfer_error = Some(error);
                    break;
                }
            }
        }
        if size == bytes {
            break;
        }
        incomplete = transfer_error;
        if attempt < 2 {
            tokio::time::sleep(Duration::from_millis(400 * (attempt + 1))).await;
        }
    }
    if size != bytes {
        return Err(incomplete.map_or_else(|| "checksumMismatch".into(), err));
    }
    file.flush().await.map_err(err)?;
    report("verify", size, bytes, "");
    if part["sha256"] != format!("{:x}", hash.finalize()) {
        return Err("checksumMismatch".into());
    }
    Ok(())
}

fn download_client(settings: &Value) -> Result<reqwest::Client> {
    let mut headers = header::HeaderMap::new();
    headers.insert(header::ACCEPT_ENCODING, header::HeaderValue::from_static("identity"));
    let mut builder = reqwest::Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(15))
        .default_headers(headers);
    if settings["proxyForRuntimeDownload"] == true {
        if let Some(url) = settings["proxyUrl"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
        {
            builder = builder.proxy(reqwest::Proxy::all(url).map_err(err)?)
        }
    }
    builder.build().map_err(err)
}

async fn download_from_sources(
    client: &reqwest::Client,
    sources: Vec<String>,
    path: &Path,
    part: &Value,
    mut report: impl FnMut(&str, u64, u64, &str),
    mut attempt: impl FnMut(&str),
) -> Result<()> {
    let mut result = Err("failed".into());
    for source in sources {
        attempt(&source);
        result = download(client, &source, path, part, &mut report).await;
        if result.is_ok() {
            return result;
        }
        let _ = tokio::fs::remove_file(path).await;
    }
    result
}

fn log_source(app: &AppHandle, url: &str, part: &Value) {
    let host = reqwest::Url::parse(url)
        .ok()
        .and_then(|url| url.host_str().map(str::to_owned));
    crate::system::log(
        app,
        "download.source",
        json!({"file":part["name"],"host":host}),
    );
}

pub(crate) async fn download_component(
    app: &AppHandle,
    url: &str,
    path: &Path,
    part: &Value,
    mut report: impl FnMut(u64, u64),
) -> Result<()> {
    let settings = network(app);
    let client = download_client(&settings)?;
    let bytes = part["bytes"].as_u64().ok_or("invalidPackage")?;
    download_from_sources(
        &client,
        urls(app, &client, url, &settings, bytes).await,
        path,
        part,
        |_, current, total, _| report(current, total),
        |source| log_source(app, source, part),
    )
    .await
}

pub(super) async fn fetch(app: &AppHandle, entry: &Entry, folder: &Path) -> Result<()> {
    let settings = network(app);
    let client = download_client(&settings)?;
    let total = entry.parts.iter().filter_map(|p| p["bytes"].as_u64()).sum();
    let mut bytes = 0;
    for part in &entry.parts {
        let name = part["name"].as_str().ok_or("invalidPackage")?;
        let url = part["url"].as_str().ok_or("invalidPackage")?;
        let part_bytes = part["bytes"].as_u64().ok_or("invalidPackage")?;
        download_from_sources(
            &client,
            urls(app, &client, url, &settings, part_bytes).await,
            &folder.join(name),
            part,
            |phase, current, _, file| progress(phase, bytes + current, total, file),
            |source| log_source(app, source, part),
        )
        .await?;
        bytes += part_bytes;
    }
    Ok(())
}

fn pip(app: &AppHandle, action: &str, dir: &Path) -> Command {
    let mut cmd = python(app);
    cmd.env(
        "PIP_CONFIG_FILE",
        if cfg!(windows) { "nul" } else { "/dev/null" },
    )
    .env("TMP", dir)
    .env("TEMP", dir)
    .env("TMPDIR", dir)
    .args([
        "-m",
        "pip",
        "--isolated",
        action,
        "--disable-pip-version-check",
        "--no-cache-dir",
        "--progress-bar",
        "off",
    ]);
    cmd
}

pub(super) async fn torch_wheels(
    app: &AppHandle,
    entry: &Entry,
    folder: &Path,
    target: Option<&Path>,
    lock: Option<&Path>,
) -> Result<()> {
    let network = network(app);
    let workdir = folder.parent().ok_or("invalidPackage")?;
    if let Some(lock) = lock {
        let mut cmd = pip(app, "install", workdir);
        cmd.args([
            "--ignore-installed",
            "--no-compile",
            "--no-warn-script-location",
            "--target",
        ])
        .arg(target.ok_or("invalidPackage")?)
        .args([
            "--no-index",
            "--only-binary=:all:",
            "--require-hashes",
            "--find-links",
        ])
        .arg(folder)
        .arg("-r")
        .arg(lock);
        run(&mut cmd, 7200).await?;
        return Ok(());
    }

    let region = if network["pypiMirrorUrl"].as_str().unwrap_or("auto") == "auto" {
        crate::download_network::mainland_china(app).await
    } else {
        None
    };
    let mut indexes = crate::download_network::pypi_mirrors(&network, region);
    indexes.push("https://pypi.org/simple/");
    let mut result = Err("failed".into());
    for index in indexes {
        let attempt = tempfile::tempdir_in(workdir).map_err(err)?;
        let mut cmd = pip(
            app,
            if target.is_some() { "install" } else { "wheel" },
            workdir,
        );
        if target.is_some() {
            cmd.args([
                "--ignore-installed",
                "--no-compile",
                "--no-warn-script-location",
                "--target",
            ]);
        } else {
            cmd.arg("--wheel-dir");
        }
        cmd.arg(attempt.path());
        cmd.args([
            "--prefer-binary",
            "--timeout",
            "20",
            "--retries",
            "2",
            "--index-url",
            index,
        ]);
        if network["proxyForPip"] == true {
            if let Some(proxy) = network["proxyUrl"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
            {
                cmd.arg("--proxy").arg(proxy);
            }
        }
        for file in &entry.parts {
            cmd.arg(folder.join(file["name"].as_str().ok_or("invalidPackage")?));
        }
        for dep in entry.item["requirements"].as_array().into_iter().flatten() {
            cmd.arg(dep.as_str().ok_or("invalidPackage")?);
        }
        crate::system::log(
            app,
            "download.pypi",
            json!({
                "host": reqwest::Url::parse(index).ok().and_then(|url| url.host_str().map(str::to_owned))
            }),
        );
        result = run(&mut cmd, 7200).await.map(|_| ());
        if result.is_ok() {
            for item in std::fs::read_dir(attempt.path()).map_err(err)? {
                let item = item.map_err(err)?;
                let destination = target.unwrap_or(folder).join(item.file_name());
                if target.is_some() || !destination.exists() {
                    std::fs::rename(item.path(), destination).map_err(err)?;
                }
            }
            return result;
        }
    }
    result
}

async fn extract(
    app: &AppHandle,
    e: &Entry,
    folder: &Path,
    target: &Path,
    lock: Option<&Path>,
) -> Result<()> {
    if e.kind == "engine" {
        return torch_wheels(app, e, folder, Some(target), lock).await;
    }
    for (index, part) in e.parts.iter().enumerate() {
        let path = folder.join(part["name"].as_str().ok_or("invalidPackage")?);
        if e.kind == "llama" {
            run(
                python(app)
                    .args(["-c", include_str!("archive.py"), "llama"])
                    .arg(path)
                    .arg(target),
                600,
            )
            .await?;
        } else {
            let destination = if e.kind == "crisp" && index != 0 {
                let backend = e.item["backend"].as_str().ok_or("invalidPackage")?;
                if cfg!(windows) {
                    run(
                        python(app)
                            .args(["-c", include_str!("archive.py"), "crisp"])
                            .arg(path)
                            .arg(target)
                            .arg(backend),
                        300,
                    )
                    .await?;
                    continue;
                }
                target.join("crispasr").join(backend)
            } else {
                target.to_path_buf()
            };
            run(
                pip(app, "install", target.parent().ok_or("invalidPackage")?)
                    .args([
                        "--no-deps",
                        "--no-index",
                        "--ignore-installed",
                        "--no-compile",
                        "--target",
                    ])
                    .arg(destination)
                    .arg(path),
                600,
            )
            .await?;
        }
    }
    Ok(())
}

pub(super) async fn install(
    app: &AppHandle,
    dir: &Path,
    entry: &Entry,
    repair: bool,
    offline: Option<(&Path, Option<&Path>)>,
) -> Result<()> {
    let id = &entry.id;
    let path = dir.join(id);
    let mut local = read_json(&dir.join("current-components.json"));
    if !local.is_object() {
        local = json!({});
    }
    let exists = path.try_exists().map_err(err)?;
    if exists && !entry.owned(&path) {
        return Err("invalidConfiguration".into());
    }
    if !repair && entry.installed(&path) {
        if let Ok(mut current) = catalog::probe(app, entry.kind, &path).await {
            if catalog::matches(&current, entry) {
                current["managed"] = json!(true);
                current["id"] = json!(id);
                current["backend"] = entry.item["backend"].clone();
                local[entry.kind] = current;
                return write_selection(dir, &local);
            }
        }
    }
    std::fs::create_dir_all(dir).map_err(err)?;
    let staging = tempfile::Builder::new()
        .prefix("staging-")
        .tempdir_in(dir)
        .map_err(err)?;
    let folder = tempfile::Builder::new()
        .prefix("staging-")
        .tempdir_in(dir)
        .map_err(err)?;
    let (source, lock) = if let Some(source) = offline {
        source
    } else {
        fetch(app, entry, folder.path()).await?;
        (folder.path(), None)
    };
    progress("extract", 0, 0, id);
    extract(app, entry, source, staging.path(), lock).await?;
    progress("check", 0, 0, id);
    let mut actual = catalog::probe(app, entry.kind, staging.path()).await?;
    if !catalog::matches(&actual, entry) {
        return Err("incompatible".into());
    }
    let marker = json!({"id":id,"kind":entry.marker_kind(),"backend":entry.item["backend"],
        "version":actual["version"],"sha256":entry.item["sha256"],"torch":actual["version"],
        "pythonAbi":entry.item["pythonAbi"],"requirementsFingerprint":entry.fingerprint(),
        "xformersVersion":actual["xformersVersion"]});
    std::fs::write(
        staging.path().join("runtime-installed.json"),
        marker.to_string(),
    )
    .map_err(err)?;
    actual["id"] = json!(id);
    actual["path"] = json!(path);
    actual["managed"] = json!(true);
    actual["backend"] = entry.item["backend"].clone();
    local[entry.kind] = actual;

    // No cancellation point between moving the working installation and persisting its replacement.
    let backup = dir.join(format!("backup-{id}-{}", Uuid::new_v4()));
    if exists {
        if !entry.owned(&path) {
            return Err("invalidConfiguration".into());
        }
        std::fs::rename(&path, &backup).map_err(err)?;
    }
    if let Err(error) = std::fs::rename(staging.path(), &path) {
        if exists {
            std::fs::rename(backup, &path).map_err(err)?;
        }
        return Err(err(error));
    }
    if let Err(error) = write_selection(dir, &local) {
        std::fs::rename(&path, staging.path()).map_err(err)?;
        if exists {
            std::fs::rename(backup, &path).map_err(err)?;
        }
        return Err(error);
    }
    if exists && entry.owned(&backup) {
        let _ = std::fs::remove_dir_all(backup);
    }
    Ok(())
}

pub(super) fn remove(dir: &Path, entry: &Entry, local: &Value) -> Result<()> {
    let path = dir.join(&entry.id);
    let mut updated = local.clone();
    updated[entry.kind] = Value::Null;
    if local[entry.kind]["bundled"] == true && entry.kind != "onnx" {
        let marker = dir.join(format!("bundled-{}.disabled", entry.id));
        std::fs::write(&marker, "disabled").map_err(err)?;
        if let Err(error) = write_selection(dir, &updated) {
            let _ = std::fs::remove_file(marker);
            return Err(error);
        }
        return Ok(());
    }
    if !entry.owned(&path) || local[entry.kind]["managed"] != true {
        return Err("invalidConfiguration".into());
    }
    let trash = dir.join(format!("removed-{}", Uuid::new_v4()));
    std::fs::rename(&path, &trash).map_err(err)?;
    if let Err(error) = write_selection(dir, &updated) {
        std::fs::rename(trash, path).map_err(err)?;
        return Err(error);
    }
    std::fs::remove_dir_all(trash).map_err(err)
}
