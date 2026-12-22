use super::catalog::Entry;
use super::*;
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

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

fn urls(url: &str, settings: &Value) -> Vec<String> {
    let mut urls = Vec::new();
    if let Some(leaf) = url
        .strip_prefix("https://download-r2.pytorch.org/whl/")
        .or_else(|| url.strip_prefix("https://download.pytorch.org/whl/"))
    {
        let selection = settings["pytorchWheelMirrorUrl"]
            .as_str()
            .unwrap_or_default();
        for host in [
            "https://mirror.sjtu.edu.cn/pytorch-wheels/",
            "https://mirrors.aliyun.com/pytorch-wheels/",
        ] {
            if selection == host || selection == "auto" {
                urls.push(format!("{host}{leaf}"))
            }
        }
    } else if url.starts_with("https://github.com/") && settings["useGithubAccelerate"] == true {
        if let Some(proxy) = settings["githubAccelerateUrl"]
            .as_str()
            .filter(|s| s.starts_with("https://"))
        {
            urls.push(format!("{}/{url}", proxy.trim_end_matches('/')));
        }
    }
    urls.push(url.into());
    urls
}

async fn download(
    client: &reqwest::Client,
    url: &str,
    path: &Path,
    part: &Value,
    completed: u64,
    total: u64,
    mut report: impl FnMut(&str, u64, u64, &str),
) -> Result<()> {
    let bytes = part["bytes"].as_u64().ok_or("invalidPackage")?;
    let mut response = client
        .get(url)
        .send()
        .await
        .map_err(err)?
        .error_for_status()
        .map_err(err)?;
    if response.content_length().is_some_and(|n| n != bytes) {
        return Err("checksumMismatch".into());
    }
    let mut file = tokio::fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(path)
        .await
        .map_err(err)?;
    let mut hash = Sha256::new();
    let mut size = 0;
    while let Some(chunk) = response.chunk().await.map_err(err)? {
        size += chunk.len() as u64;
        if size > bytes {
            return Err("checksumMismatch".into());
        }
        file.write_all(&chunk).await.map_err(err)?;
        hash.update(&chunk);
        report(
            "download",
            completed + size,
            total,
            part["name"].as_str().unwrap_or_default(),
        );
    }
    file.flush().await.map_err(err)?;
    report("verify", completed + size, total, "");
    if size != bytes || part["sha256"] != format!("{:x}", hash.finalize()) {
        return Err("checksumMismatch".into());
    }
    Ok(())
}

fn download_client(settings: &Value) -> Result<reqwest::Client> {
    let mut builder = reqwest::Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(20))
        .read_timeout(Duration::from_secs(90));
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

pub(crate) async fn download_component(
    app: &AppHandle,
    url: &str,
    path: &Path,
    part: &Value,
    mut report: impl FnMut(u64, u64),
) -> Result<()> {
    let settings = network(app);
    let client = download_client(&settings)?;
    let total = part["bytes"].as_u64().ok_or("invalidPackage")?;
    let mut result = Err("failed".into());
    for source in urls(url, &settings) {
        result = download(
            &client,
            &source,
            path,
            part,
            0,
            total,
            |_, current, total, _| report(current, total),
        )
        .await;
        if result.is_ok() {
            return result;
        }
        let _ = tokio::fs::remove_file(path).await;
    }
    result
}

pub(super) async fn fetch(app: &AppHandle, entry: &Entry, folder: &Path) -> Result<()> {
    let settings = network(app);
    let client = download_client(&settings)?;
    let total = entry.parts.iter().filter_map(|p| p["bytes"].as_u64()).sum();
    let mut bytes = 0;
    for part in &entry.parts {
        let name = part["name"].as_str().ok_or("invalidPackage")?;
        let path = folder.join(name);
        let mut result = Err("failed".into());
        for url in urls(part["url"].as_str().ok_or("invalidPackage")?, &settings) {
            result = download(&client, &url, &path, part, bytes, total, progress).await;
            if result.is_ok() {
                break;
            }
            let _ = tokio::fs::remove_file(&path).await;
        }
        result?;
        bytes += part["bytes"].as_u64().ok_or("invalidPackage")?;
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
    let mut cmd = pip(
        app,
        if target.is_some() { "install" } else { "wheel" },
        folder.parent().ok_or("invalidPackage")?,
    );
    if let Some(path) = target {
        cmd.args([
            "--ignore-installed",
            "--no-compile",
            "--no-warn-script-location",
            "--target",
        ])
        .arg(path);
    } else {
        cmd.arg("--wheel-dir").arg(folder);
    }
    if let Some(lock) = lock {
        cmd.args([
            "--no-index",
            "--only-binary=:all:",
            "--require-hashes",
            "--find-links",
        ])
        .arg(folder)
        .arg("-r")
        .arg(lock);
    } else {
        let index = network["pypiMirrorUrl"]
            .as_str()
            .filter(|s| s.starts_with("https://"))
            .unwrap_or("https://pypi.org/simple/");
        cmd.args([
            "--prefer-binary",
            "--timeout",
            "120",
            "--retries",
            "5",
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
    }
    run(&mut cmd, 7200).await?;
    Ok(())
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
