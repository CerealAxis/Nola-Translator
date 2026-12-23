use super::*;
use sha2::{Digest, Sha256};

pub(super) fn target() -> String {
    let platform = if cfg!(windows) {
        "win32"
    } else if cfg!(target_os = "macos") {
        "darwin"
    } else {
        "linux"
    };
    format!(
        "{platform}-{}",
        if cfg!(target_arch = "aarch64") {
            "arm64"
        } else {
            "x64"
        }
    )
}

pub(super) struct Entry {
    pub id: String,
    pub kind: &'static str,
    pub item: Value,
    pub parts: Vec<Value>,
}

impl Entry {
    pub fn marker_kind(&self) -> &str {
        if self.kind == "engine" {
            "python"
        } else {
            self.kind
        }
    }

    pub fn owned(&self, path: &Path) -> bool {
        if !std::fs::symlink_metadata(path).is_ok_and(|m| m.is_dir() && !m.is_symlink()) {
            return false;
        }
        let marker = read_json(&path.join("runtime-installed.json"));
        marker["id"] == self.id && marker["kind"] == self.marker_kind()
    }

    pub fn fingerprint(&self) -> String {
        let mut requirements: Vec<_> = self.item["requirements"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|s| s.as_str().map(str::to_owned))
            .collect();
        if requirements
            .iter()
            .any(|s| s.starts_with("compressed-tensors=="))
        {
            if let Some(part) = self.parts.iter().find(|p| {
                p["name"]
                    .as_str()
                    .is_some_and(|s| s.starts_with("torchvision-"))
            }) {
                requirements.push(format!(
                    "torchvision:{}",
                    part["sha256"].as_str().unwrap_or_default()
                ));
            }
        }
        requirements.sort();
        format!("{:x}", Sha256::digest(requirements.join("\n")))
    }

    pub fn installed(&self, path: &Path) -> bool {
        self.owned(path)
            && (self.kind != "engine"
                || read_json(&path.join("runtime-installed.json"))["requirementsFingerprint"]
                    == self.fingerprint())
    }
}

fn array(src: &str) -> Value {
    serde_json::from_str(src.trim_start_matches('\u{feff}')).expect("runtime catalog")
}

static CATALOG: LazyLock<Vec<Entry>> = LazyLock::new(|| {
    let mut data = if cfg!(windows) {
        let mut crisp = Vec::new();
        crisp.push(json!({"id":"crispasr-0-8-43-vulkan","name":"CrispASR 0.8.43 (Vulkan + CPU)","version":"0.8.43","backend":"vulkan","files":[
          {"url":"https://files.pythonhosted.org/packages/5c/06/2ed13aeedd45410c0d1ec1fd4e16aa645b4d197ff20243dd0cc893fcb6e5/crispasr-0.8.43-py3-none-win_amd64.whl",
           "name":"crispasr-0.8.43-py3-none-win_amd64.whl","bytes":14522754,"sha256":"546184aa746ec9f46ca568ae98ec5e436edb518a9bb56b445d9cfdbec431db7f"},
          {"url":"https://github.com/CrispStrobe/CrispASR/releases/download/v0.8.43/crispasr-0.8.43%2Bvulkan-py3-none-win_amd64.whl",
           "name":"crispasr-0.8.43+vulkan-py3-none-win_amd64.whl","bytes":28714544,"sha256":"08854cc005537d925ea3191e63b3dc840191a58a961844dc61403f64e5904678"}
        ]}));
        for release in array(include_str!("../../shared/crisp-runtime-wheels.json"))
            .as_array()
            .unwrap()
        {
            let version = release["version"].as_str().unwrap();
            for backend in ["cuda", "vulkan", "cpu"] {
                let mut parts = vec![release["cpu"].clone()];
                if backend != "cpu" {
                    parts.push(release[backend].clone())
                }
                crisp.push(json!({"id":format!("crispasr-{}-{backend}",version.replace('.',"-")),
                    "name":format!("CrispASR {version} ({backend})"),"version":version,"backend":backend,"files":parts}));
            }
        }
        json!({"packages":array(include_str!("../../../build/runtime-catalog.json"))["packages"],
               "recipes":array(include_str!("../../../build/runtime-recipes.json"))["recipes"],
               "onnx":array(include_str!("../../shared/onnx-runtime-wheels.json")),"crisp":crisp})
    } else {
        array(include_str!("../../shared/runtime-platforms.json"))[target()].take()
    };
    let mut result = Vec::new();
    for (kind, field) in [
        ("engine", "recipes"),
        ("llama", "packages"),
        ("onnx", "onnx"),
        ("crisp", "crisp"),
    ] {
        for item in data[field].as_array_mut().into_iter().flatten() {
            let mut parts = match kind {
                "crisp" => item["files"].as_array().unwrap().clone(),
                "onnx" => {
                    let backend = item["backend"].as_str().unwrap().to_owned();
                    let version = item["version"].as_str().unwrap().to_owned();
                    item["id"] = json!(format!("onnx-{backend}-{}", version.replace('.', "-")));
                    item["name"] = json!(format!("ONNX Runtime {version} ({backend})"));
                    vec![item.clone()]
                }
                _ => {
                    let mut files = vec![if kind == "engine" {
                        item["wheel"].clone()
                    } else {
                        item.clone()
                    }];
                    files.extend(item["companions"].as_array().into_iter().flatten().cloned());
                    files
                }
            };
            for (i, p) in parts.iter_mut().enumerate() {
                if kind == "llama" {
                    let leaf = p["url"]
                        .as_str()
                        .unwrap()
                        .rsplit('/')
                        .next()
                        .unwrap()
                        .replace("%2B", "+");
                    p["name"] = json!(format!("{i:02}-{leaf}"));
                } else if kind != "crisp" {
                    p["name"] = p["filename"].clone()
                }
            }
            result.push(Entry {
                id: item["id"].as_str().unwrap().into(),
                kind,
                item: item.take(),
                parts,
            });
        }
    }
    result
});

pub(super) fn entry(id: &str) -> Result<&'static Entry> {
    CATALOG
        .iter()
        .find(|item| item.id == id)
        .ok_or_else(|| "invalidConfiguration".into())
}

pub(super) fn recover(dir: &Path) -> Result<()> {
    for backup in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let file = backup.file_name();
        let Some(name) = file.to_str().and_then(|s| s.strip_prefix("backup-")) else {
            continue;
        };
        let Some(e) = CATALOG.iter().find(|e| {
            name.strip_prefix(&e.id)
                .is_some_and(|tail| tail.starts_with('-') && e.owned(&backup.path()))
        }) else {
            continue;
        };
        let dest = dir.join(&e.id);
        if !dest.try_exists().map_err(err)? {
            std::fs::rename(backup.path(), dest).map_err(err)?;
        }
    }
    Ok(())
}

pub(super) fn external(kind: &str) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    let mut push = |p: PathBuf| {
        if p.is_absolute() && !paths.contains(&p) {
            paths.push(p)
        }
    };
    for p in std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()) {
        match kind {
            "engine" => {
                for root in [Some(p.as_path()), p.parent()].into_iter().flatten() {
                    push(root.join(if cfg!(windows) {
                        "Lib/site-packages"
                    } else {
                        "lib/python3.12/site-packages"
                    }))
                }
            }
            "llama" => push(p),
            _ => return Vec::new(),
        }
    }
    if kind == "engine" {
        for p in std::env::split_paths(&std::env::var_os("PYTHONPATH").unwrap_or_default()) {
            push(p)
        }
    }
    paths
}

fn missing() -> Value {
    json!({"path":"","status":"missing","backend":"","version":"","gpuAvailable":false,"reason":""})
}

async fn llama(path: &Path) -> Result {
    let exe = path.join(if cfg!(windows) {
        "llama-server.exe"
    } else {
        "llama-server"
    });
    let output = tokio::time::timeout(
        Duration::from_secs(15),
        command(&exe).arg("--version").current_dir(path).output(),
    )
    .await
    .map_err(|_| "requestTimeout")?
    .map_err(err)?;
    let version = format!(
        "{}\n{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    if !output.status.success() {
        return Err(version.chars().take(512).collect());
    }
    // Newer builds print "version: 0.6.0-dev (build 11532, commit ...)".
    let version = version
        .split_whitespace()
        .map(|word| word.trim_matches(['(', ')', ',']))
        .collect::<Vec<_>>()
        .windows(2)
        .find(|s| matches!(s[0], "build" | "version:") && s[1].parse::<u64>().is_ok())
        .map(|s| format!("b{}", s[1]))
        .unwrap_or_else(|| version.chars().take(128).collect());
    let names = std::fs::read_dir(path)
        .map_err(err)?
        .flatten()
        .map(|f| f.file_name().to_string_lossy().to_lowercase())
        .collect::<Vec<_>>()
        .join(" ");
    let backend = ["cuda", "vulkan", "sycl", "openvino", "hip", "rocm", "metal"]
        .into_iter()
        .find(|name| names.contains(&format!("ggml-{name}")))
        .unwrap_or("cpu");
    let gpu = if backend == "cpu" {
        false
    } else {
        let output = tokio::time::timeout(
            Duration::from_secs(15),
            command(&exe)
                .current_dir(path)
                .arg("--list-devices")
                .output(),
        )
        .await;
        output.is_ok_and(|o| {
            o.is_ok_and(|s| {
                [s.stdout, s.stderr].iter().any(|bytes| {
                    String::from_utf8_lossy(bytes).lines().any(|line| {
                        line.split_once(':').is_some_and(|(name, _)| {
                            matches!(
                                name.trim()
                                    .trim_end_matches(|c: char| c.is_ascii_digit())
                                    .to_lowercase()
                                    .as_str(),
                                "cuda"
                                    | "vulkan"
                                    | "sycl"
                                    | "hip"
                                    | "rocm"
                                    | "openvino"
                                    | "metal"
                                    | "mtl"
                            )
                        })
                    })
                })
            })
        })
    };
    let mut result = json!({"version":version,"backend":if backend=="hip"{"rocm"}else{backend},"gpuAvailable":gpu});
    if let Some((_, cuda)) = names.split_once("cudart64_") {
        result["cudaVersion"] = json!(cuda.split('.').next())
    }
    Ok(result)
}

pub(super) async fn probe(app: &AppHandle, kind: &str, path: &Path) -> Result {
    let mut actual = if kind == "llama" {
        llama(path).await?
    } else {
        let out = run(
            python(app)
                .args(["-c", include_str!("probe.py"), kind])
                .arg(path),
            90,
        )
        .await?;
        serde_json::from_str(out.lines().last().unwrap_or("")).map_err(err)?
    };
    actual["status"] = json!("ready");
    actual["reason"] = json!("");
    actual["path"] = json!(path);
    Ok(actual)
}

pub(super) fn matches(actual: &Value, entry: &Entry) -> bool {
    let backend = match entry.item["backend"].as_str().unwrap_or_default() {
        "cuda11" | "cuda12" => "cuda",
        item => item,
    };
    let version = actual["version"]
        .as_str()
        .unwrap_or_default()
        .split('+')
        .next()
        .unwrap_or_default();
    actual["backend"] == backend
        && if entry.kind == "engine" {
            entry.item["torchVersion"] == version
        } else {
            entry.item["version"] == version
        }
}

pub(super) fn bundled_entry(app: &AppHandle, kind: &str) -> Option<(&'static Entry, PathBuf)> {
    let root = bundle_dir(app)?;
    let manifest = read_json(&root.join("manifest.json"));
    for id in manifest["runtimes"].as_array()?.iter().filter_map(Value::as_str) {
        let Ok(entry) = entry(id) else { continue };
        if entry.kind != kind {
            continue;
        }
        let path = root.join("runtimes").join(id);
        if entry.owned(&path) {
            return Some((entry, path));
        }
    }
    None
}

async fn find(app: &AppHandle, dir: &Path, saved: &Value, kind: &str) -> Value {
    let mut options: Vec<_> = CATALOG
        .iter()
        .filter(|e| e.kind == kind && e.owned(&dir.join(&e.id)))
        .collect();
    options.sort_by_key(|e| saved[kind]["id"] != e.id);
    let mut problem = missing();
    for e in options {
        let path = dir.join(&e.id);
        match probe(app, kind, &path).await {
            Ok(mut actual) if matches(&actual, e) => {
                actual["id"] = json!(&e.id);
                actual["backend"] = e.item["backend"].clone();
                actual["managed"] = json!(true);
                return actual;
            }
            reason if problem["status"] == "missing" => {
                problem["status"] = json!("incompatible");
                problem["path"] = json!(path);
                problem["id"] = json!(&e.id);
                problem["managed"] = json!(true);
                problem["reason"] = json!(reason.err().unwrap_or_else(|| "incompatible".into()));
            }
            _ => (),
        }
    }
    if kind != "llama" {
        let binary = engine::python(app);
        let base = binary.parent().unwrap_or(dir);
        let modules = if cfg!(windows) {
            base.join("Lib/site-packages")
        } else {
            base.join("../lib/python3.12/site-packages")
        };
        let module = match kind {
            "engine" => "torch",
            "onnx" => "onnxruntime",
            _ => "crispasr",
        };
        if modules.join(module).join("__init__.py").is_file() {
            if let Ok(mut actual) = probe(app, kind, &modules).await {
                if let Some(e) = CATALOG
                    .iter()
                    .find(|e| e.kind == kind && matches(&actual, e))
                {
                    if dir.join(format!("bundled-{}.disabled", e.id)).is_file() {
                        return problem;
                    }
                    actual["id"] = json!(&e.id);
                }
                actual["bundled"] = json!(true);
                return actual;
            }
        }
    }
    let mut paths = external(kind);
    paths.sort_by_key(|p| saved[kind]["path"].as_str() != p.to_str());
    for path in paths {
        let file = if kind == "engine" {
            "torch/__init__.py"
        } else if cfg!(windows) {
            "llama-server.exe"
        } else {
            "llama-server"
        };
        if path.join(file).is_file() {
            if let Ok(mut actual) = probe(app, kind, &path).await {
                if let Some(e) = CATALOG
                    .iter()
                    .find(|e| e.kind == kind && matches(&actual, e))
                {
                    actual["id"] = json!(&e.id);
                }
                actual["managed"] = json!(false);
                return actual;
            }
        }
    }
    if let Some((entry, path)) = bundled_entry(app, kind) {
        if !dir.join(format!("bundled-{}.disabled", entry.id)).is_file() {
            if let Ok(mut actual) = probe(app, kind, &path).await {
                if matches(&actual, entry) {
                    actual["id"] = json!(&entry.id);
                    actual["backend"] = entry.item["backend"].clone();
                    actual["bundled"] = json!(true);
                    return actual;
                }
            }
        }
    }
    problem
}

async fn hardware() -> Value {
    let mut adapters = Vec::new();
    #[cfg(windows)]
    {
        let data=run(command("powershell.exe").args(["-NoProfile","-NonInteractive","-Command",
            "[Console]::OutputEncoding=[Text.Encoding]::UTF8; ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_VideoController | Select-Object Name,PNPDeviceID,DriverVersion)"]),12).await.unwrap_or_default();
        let values: Value =
            serde_json::from_str(data.trim_start_matches('\u{feff}')).unwrap_or_default();
        for item in values.as_array().into_iter().flatten() {
            let id = item["PNPDeviceID"]
                .as_str()
                .unwrap_or_default()
                .to_uppercase();
            if !id.starts_with("PCI\\") {
                continue;
            }
            let vendor = if id.contains("VEN_10DE") {
                "nvidia"
            } else if id.contains("VEN_1002") {
                "amd"
            } else if id.contains("VEN_8086") {
                "intel"
            } else {
                "other"
            };
            adapters.push(json!({"name":item["Name"],"driver":item["DriverVersion"],"hardwareId":id,"vendor":vendor}));
        }
    }
    #[cfg(target_os = "linux")]
    for gpu in std::fs::read_dir("/sys/bus/pci/devices")
        .into_iter()
        .flatten()
        .flatten()
    {
        if !std::fs::read_to_string(gpu.path().join("class"))
            .unwrap_or_default()
            .starts_with("0x03")
        {
            continue;
        }
        let id = gpu.file_name().to_string_lossy().into_owned();
        let vendor = match std::fs::read_to_string(gpu.path().join("vendor"))
            .unwrap_or_default()
            .trim()
        {
            "0x10de" => "nvidia",
            "0x1002" => "amd",
            "0x8086" => "intel",
            _ => "other",
        };
        let name = run(command("lspci").args(["-s", &id]), 2)
            .await
            .unwrap_or_else(|_| format!("{vendor} {id}"));
        adapters.push(json!({"name":name,"driver":"","hardwareId":id,"vendor":vendor}));
    }
    #[cfg(target_os = "macos")]
    if let Ok(text) = run(
        command("/usr/sbin/system_profiler").args(["SPDisplaysDataType", "-json"]),
        10,
    )
    .await
    {
        let data: Value = serde_json::from_str(&text).unwrap_or_default();
        for gpu in data["SPDisplaysDataType"].as_array().into_iter().flatten() {
            let name = gpu["sppci_model"]
                .as_str()
                .or(gpu["_name"].as_str())
                .unwrap_or_default();
            let vendor = if name.contains("AMD") {
                "amd"
            } else if name.contains("Intel") {
                "intel"
            } else {
                "other"
            };
            adapters.push(json!({"name":name,"driver":gpu["spdisplays_metal"],"hardwareId":name,"vendor":vendor}));
        }
    }
    let driver = run(
        command("nvidia-smi").args(["--query-gpu=driver_version", "--format=csv,noheader"]),
        5,
    )
    .await
    .unwrap_or_default();
    let lowest = driver
        .lines()
        .map(str::trim)
        .filter(|s| s.split('.').all(|v| v.parse::<u32>().is_ok()))
        .min_by_key(|s| {
            s.split('.')
                .filter_map(|v| v.parse::<u32>().ok())
                .collect::<Vec<_>>()
        });
    // The driver reports the CUDA level it supports independently of any installed toolkit.
    let cuda = if lowest.is_some() {
        run(&mut command("nvidia-smi"), 5)
            .await
            .ok()
            .and_then(|output| {
                let (_, version) = output.split_once("CUDA Version:")?;
                Some(version.split_whitespace().next()?.to_owned())
            })
    } else {
        None
    };
    let (ort12, ort13) = if lowest.is_none() {
        (false, false)
    } else if cfg!(windows) {
        let path = std::env::var_os("PATH").unwrap_or_default();
        let has_dlls = |names: &[&str]| {
            names.iter().all(|name| {
                std::env::split_paths(&path)
                    .any(|p| p.is_absolute() && p.join(format!("{name}.dll")).is_file())
            })
        };
        (
            has_dlls(&[
                "cudart64_12",
                "cublas64_12",
                "cublasLt64_12",
                "cufft64_11",
                "cudnn64_9",
            ]),
            has_dlls(&[
                "cudart64_13",
                "cublas64_13",
                "cublasLt64_13",
                "cufft64_12",
                "cudnn64_9",
            ]),
        )
    } else if cfg!(target_os = "linux") {
        // The Linux catalog only ships the CUDA 13 ONNX wheel.
        let cache = run(command("ldconfig").arg("-p"), 3)
            .await
            .unwrap_or_default();
        let path = std::env::var_os("LD_LIBRARY_PATH").unwrap_or_default();
        let available = [
            "libcudart.so.13",
            "libcublas.so.13",
            "libcublasLt.so.13",
            "libcufft.so.12",
            "libcudnn.so.9",
        ]
        .iter()
        .all(|name| {
            cache.lines().any(|line| {
                line.split_whitespace().next() == Some(*name) && line.contains("x86-64")
            }) || std::env::split_paths(&path).any(|p| p.is_absolute() && p.join(name).is_file())
        });
        (false, available)
    } else {
        (false, false)
    };
    json!({"adapters":adapters,"nvidiaDriver":lowest,"maxCudaVersion":cuda,
        "onnxCuda12Available":ort12,"onnxCuda13Available":ort13,"notes":[]})
}

pub(super) async fn inspect(app: &AppHandle, dir: &Path, saved: &Value) -> Result {
    let mut recipes = Vec::new();
    let mut packages = Vec::new();
    for entry in CATALOG.iter() {
        let mut item = entry.item.clone();
        item["installed"] = json!(entry.installed(&dir.join(&entry.id))
            || bundled_entry(app, entry.kind).is_some_and(|(packaged, _)| packaged.id == entry.id));
        if entry.kind == "engine" {
            item["available"] = json!(true);
            item["reason"] = json!("");
            recipes.push(item)
        } else if entry.kind == "llama" {
            packages.push(item)
        }
    }
    let (hardware, base, torch, llama, crisp, onnx) = tokio::join!(
        hardware(),
        async {
            run(python(app).args(["-c","import sys,struct;assert sys.version_info[:2]==(3,12) and struct.calcsize('P')==8;print(sys.version.split()[0])"]),15).await
        },
        find(app, dir, saved, "engine"),
        find(app, dir, saved, "llama"),
        find(app, dir, saved, "crisp"),
        find(app, dir, saved, "onnx")
    );
    let python = json!({"path":engine::python(app),"ready":base.is_ok(),"version":base.as_ref().ok().cloned().unwrap_or_default(),"reason":base.err().unwrap_or_default()});
    Ok(
        json!({"packages":packages,"recipes":recipes,"hardware":hardware,"python":python,
        "recommendation":{"engineId":null,"llamaId":null,"reasons":[]},"directory":dir,
        "local":{"engine":torch,"llama":llama,"crisp":crisp,"onnx":onnx}}),
    )
}
