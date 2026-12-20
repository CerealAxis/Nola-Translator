//! Install only catalogued Unity files and restore only unchanged files owned by the receipt.
use super::*;
use std::io::{Read, Seek, SeekFrom, Write};

const COMPONENTS: [&str; 8] = [
    "BepInEx",
    "winhttp.dll",
    "doorstop_config.ini",
    "MelonLoader",
    "run_bepinex.sh",
    "libdoorstop.so",
    "libdoorstop.dylib",
    ".doorstop_version",
];
const META: &str = ".nola-unity";
const CONFIG: &str = ".nola-unity/session.json";
const INVALID: &str = "unityBundleInvalid";
const CONFLICT: &str = "unityInstallationConflict";
const SESSION: &str = "unitySessionConfigConflict";

fn ordinary(path: &Path) -> bool {
    path.ancestors().all(|part| match part.symlink_metadata() {
        Ok(m) => {
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                m.file_attributes() & 0x400 == 0
            }
            #[cfg(not(windows))]
            {
                !m.is_symlink()
            }
        }
        Err(e) => e.kind() == std::io::ErrorKind::NotFound,
    })
}

#[cfg(windows)]
fn identity(path: &Path) -> Result<String, String> {
    use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
    use windows_sys::Win32::Storage::FileSystem::*;
    let file = fs::OpenOptions::new()
        .read(true)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS)
        .open(path)
        .map_err(err)?;
    let mut data = BY_HANDLE_FILE_INFORMATION::default();
    // The file object keeps its OS handle alive for the duration of the call.
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut data) } == 0 {
        return Err(err(std::io::Error::last_os_error()));
    }
    Ok(format!(
        "{}:{}",
        data.dwVolumeSerialNumber,
        ((data.nFileIndexHigh as u64) << 32) | data.nFileIndexLow as u64
    ))
}
#[cfg(unix)]
fn identity(path: &Path) -> Result<String, String> {
    use std::os::unix::fs::MetadataExt;
    let stat = path.symlink_metadata().map_err(err)?;
    Ok(format!("{}:{}", stat.dev(), stat.ino()))
}

#[cfg(windows)]
fn running(executable: &Path) -> Result<bool, String> {
    use windows_sys::Win32::{
        Foundation::{CloseHandle, INVALID_HANDLE_VALUE},
        System::Diagnostics::ToolHelp::*,
    };
    let name = executable
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or("invalidExecutable")?;
    // Iterate process names without opening the game or reading process memory.
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE {
            return Err("unityProcessCheckFailed".into());
        }
        let mut p = PROCESSENTRY32W::default();
        p.dwSize = std::mem::size_of_val(&p) as u32;
        let mut next = Process32FirstW(snapshot, &mut p);
        let mut found = false;
        while next != 0 {
            let n = p.szExeFile.iter().take_while(|&&v| v != 0).count();
            if String::from_utf16_lossy(&p.szExeFile[..n]).eq_ignore_ascii_case(name) {
                found = true;
                break;
            }
            next = Process32NextW(snapshot, &mut p)
        }
        CloseHandle(snapshot);
        Ok(found)
    }
}
#[cfg(target_os = "linux")]
fn running(executable: &Path) -> Result<bool, String> {
    // Linux truncates comm to 15 bytes. Compare the actual executable for long game names.
    let path = executable.canonicalize().map_err(err)?;
    let mut entries = fs::read_dir("/proc").map_err(err)?;
    Ok(entries.any(|entry| {
        let Ok(process) = entry else { return false };
        process.file_name().to_string_lossy().parse::<u32>().is_ok()
            && fs::read_link(process.path().join("exe")).is_ok_and(|exe| exe == path)
    }))
}
#[cfg(target_os = "macos")]
fn running(executable: &Path) -> Result<bool, String> {
    let list = std::process::Command::new("ps")
        .args(["-axo", "comm="])
        .output()
        .map_err(err)?;
    if !list.status.success() {
        return Err("unityProcessCheckFailed".into());
    }
    Ok(String::from_utf8_lossy(&list.stdout)
        .lines()
        .any(|p| Path::new(p).file_name() == executable.file_name()))
}

fn architecture(path: &Path) -> Option<&'static str> {
    if !ordinary(path) {
        return None;
    }
    let mut file = fs::File::open(path).ok()?;
    let mut head = [0u8; 64];
    file.read_exact(&mut head).ok()?;
    if cfg!(target_os = "linux") {
        return (&head[..4] == b"\x7fELF" && head[4] == 2 && head[18] == 62).then_some("x64");
    }
    if cfg!(target_os = "macos") {
        return match u32::from_le_bytes(head[4..8].try_into().ok()?) {
            0x01000007 => Some("x64"),
            0x0100000c => Some("arm64"),
            _ if head[..4] == [0xca, 0xfe, 0xba, 0xbe] => Some(if cfg!(target_arch = "aarch64") {
                "arm64"
            } else {
                "x64"
            }),
            _ => None,
        };
    }
    let offset = u32::from_le_bytes(head[60..].try_into().ok()?) as u64;
    if &head[..2] != b"MZ" || !(64..=1024 * 1024).contains(&offset) {
        return None;
    }
    file.seek(SeekFrom::Start(offset)).ok()?;
    file.read_exact(&mut head[..26]).ok()?;
    let field = |i: usize| u16::from_le_bytes([head[i], head[i + 1]]);
    let count = field(6);
    if &head[..4] != b"PE\0\0"
        || !(1..=96).contains(&count)
        || field(22) & 0x2002 != 2
        || file.metadata().ok()?.len() < offset + 24 + u64::from(field(20)) + 40 * u64::from(count)
    {
        return None;
    }
    match (field(4), field(24), field(20)) {
        (0x14c, 0x10b, 96..) => Some("x86"),
        (0x8664, 0x20b, 112..) => Some("x64"),
        (0xaa64, 0x20b, 112..) => Some("arm64"),
        _ => None,
    }
}
pub(super) fn inspect(path: &Path) -> Value {
    let bad = |reason: &str| json!({"status":"unrecognized","path":path,"reason":reason});
    if !path.is_absolute() || path.parent().is_none() || !ordinary(path) || !path.is_dir() {
        return bad("directoryUnavailable");
    }
    let Ok(files) = fs::read_dir(path) else {
        return bad("directoryUnavailable");
    };
    let mut candidates = vec![];
    for entry in files.flatten() {
        let p = entry.path();
        let Some(stem) = p.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        if cfg!(windows)
            && p.extension().is_some_and(|s| s.eq_ignore_ascii_case("exe"))
            && path.join("UnityPlayer.dll").is_file()
        {
            let data = path.join(format!("{stem}_Data"));
            if data.is_dir() {
                candidates.push((p, data))
            }
        } else if cfg!(target_os = "linux")
            && stem.ends_with("_Data")
            && path.join("UnityPlayer.so").is_file()
        {
            let name = stem.trim_end_matches("_Data");
            if let Some(exe) = [path.join(format!("{name}.x86_64")), path.join(name)]
                .into_iter()
                .find(|e| e.is_file())
            {
                candidates.push((exe, p));
            }
        } else if cfg!(target_os = "macos") && p.extension().is_some_and(|s| s == "app") {
            let data = p.join("Contents/Resources/Data");
            if p.join("Contents/Frameworks/UnityPlayer.dylib").is_file() && data.is_dir() {
                candidates.push((p.join("Contents/MacOS").join(stem), data));
            }
        }
    }
    if candidates.len() != 1 {
        return bad(if candidates.is_empty() {
            "notUnity"
        } else {
            "multipleGames"
        });
    }
    let (exe, data) = candidates.remove(0);
    let Some(arch) = architecture(&exe) else {
        return bad("invalidExecutable");
    };
    let mono = if cfg!(windows) {
        data.join("Managed").is_dir()
            && (path
                .join("MonoBleedingEdge/EmbedRuntime/mono-2.0-bdwgc.dll")
                .is_file()
                || path.join("Mono/EmbedRuntime/mono.dll").is_file())
    } else {
        data.join("Managed/mscorlib.dll").is_file()
    };
    let il2cpp = data
        .join("il2cpp_data/Metadata/global-metadata.dat")
        .is_file()
        && (!cfg!(windows) || path.join("GameAssembly.dll").is_file());
    if mono == il2cpp || !ordinary(&data) {
        return bad("runtimeUnverified");
    }
    let mut result = json!({"status":"recognized","path":path,"executable":exe,"runtime":if mono{"mono"}else{"il2cpp"},"architecture":arch,
        "components":COMPONENTS.into_iter().filter(|s|path.join(s).exists()).collect::<Vec<_>>()});
    if let Ok(file) = fs::File::open(data.join("globalgamemanagers")) {
        let mut bytes = Vec::new();
        let _ = file.take(4096).read_to_end(&mut bytes);
        if let Some(v) =
            regex::Regex::new(r"\b(?:[3-9]|20\d{2}|6000)\.\d{1,2}\.\d{1,3}[abfp]\d{1,3}\b")
                .unwrap()
                .find(&String::from_utf8_lossy(&bytes))
        {
            result["unityVersion"] = json!(v.as_str());
        }
    }
    result
}

pub(super) fn variant(info: &Value) -> Option<String> {
    let variant = format!(
        "{}-{}",
        info["runtime"].as_str()?,
        info["architecture"].as_str()?
    );
    (variant == "mono-x64"
        || (cfg!(windows) && matches!(variant.as_str(), "mono-x86" | "il2cpp-x64")))
    .then_some(variant)
}

pub(super) fn offline_library(info: &Value) -> Option<(String, String)> {
    let (branch, _) = info["unityVersion"].as_str()?.rsplit_once('.')?;
    let libraries: HashMap<String, String> =
        serde_json::from_str(include_str!("../../../../native/game-unity/libraries.json")).ok()?;
    libraries
        .into_iter()
        .find(|(version, _)| version.rsplit_once('.').is_some_and(|(v, _)| v == branch))
}

pub(super) struct Installation {
    root: PathBuf,
    variant: String,
    exe: PathBuf,
    source: PathBuf,
    receipt: PathBuf,
    journal: Value,
}
fn safe(root: &Path, relative: &Value) -> Result<PathBuf, String> {
    let s = relative
        .as_str()
        .filter(|s| {
            s.len() <= 1000
                && s.split('/').all(|p| {
                    !p.is_empty()
                        && !p.ends_with(['.', ' '])
                        && !p.contains([':', '\\', '<', '>', '"', '|', '?', '*', '\0'])
                })
        })
        .ok_or(INVALID)?;
    let path = root.join(s);
    if !ordinary(&path) {
        return Err("unityDirectoryLinked".into());
    }
    Ok(path)
}
fn owned(path: &Path, entry: &Value) -> bool {
    path.is_file()
        && ordinary(path)
        && identity(path).is_ok_and(|id| entry["id"] == id)
        && digest(path).is_ok_and(|hash| entry["sha256"] == hash)
}

fn copy_offline(source: &Path, target: &Path, hash: &str, reuse: bool) -> Result<(), String> {
    if reuse {
        if !target.is_file() || digest(target)? != hash {
            return Err(CONFLICT.into());
        }
    } else {
        fs::create_dir_all(target.parent().ok_or(INVALID)?).map_err(err)?;
        let mut output = fs::File::create_new(target).map_err(err)?;
        std::io::copy(&mut fs::File::open(source).map_err(err)?, &mut output).map_err(err)?;
        if digest(target)? != hash {
            return Err(INVALID.into());
        }
    }
    Ok(())
}
impl Installation {
    pub fn new(app: &AppHandle, root: &Path) -> Result<Option<Self>, String> {
        Self::open(
            root,
            &bundle(app, "game-unity")?,
            &app.state::<Desktop>().root.join("unity-installations"),
        )
    }
    fn open(root: &Path, bundle_dir: &Path, receipts: &Path) -> Result<Option<Self>, String> {
        let info = inspect(root);
        let Some(exe) = info["executable"].as_str() else {
            return Ok(None);
        };
        let Some(variant) = variant(&info) else {
            return Ok(None);
        };
        let source = bundle_dir.join(&variant);
        let real = root.canonicalize().map_err(err)?;
        let mut key = real.to_string_lossy().into_owned();
        if cfg!(windows) {
            key = key.trim_start_matches(r"\\?\").to_lowercase();
        }
        let receipt = receipts.join(format!("{:x}.json", Sha256::digest(key)));
        let journal = read_json(&receipt);
        if receipt.exists()
            && (journal["rootId"] != identity(root)?
                || journal["executable"] != exe
                || !journal["files"].is_array())
        {
            return Err(CONFLICT.into());
        }
        Ok(Some(Self {
            root: root.into(),
            variant,
            exe: exe.into(),
            source,
            receipt,
            journal,
        }))
    }
    fn status(&self, status: &str, conflicts: Vec<Value>) -> Value {
        json!({"status":status,"variant":self.variant,"conflicts":conflicts})
    }
    pub fn check(&self) -> Reply {
        let mut conflicts = vec![];
        if self.journal.is_object() {
            for item in self.journal["files"].as_array().ok_or(CONFLICT)? {
                if !owned(&safe(&self.root, &item["path"])?, item) {
                    conflicts.push(item["path"].clone())
                }
            }
            return Ok(self.status(
                if conflicts.is_empty()
                    && self.journal["phase"] == "installed"
                    && self.journal["variant"] == self.variant
                {
                    "installed"
                } else {
                    "partial"
                },
                conflicts,
            ));
        }
        for name in COMPONENTS.into_iter().chain([META]) {
            let p = self.root.join(name);
            if name == "BepInEx" && p.is_dir() && ordinary(&p) {
                for entry in fs::read_dir(&p).map_err(err)?.flatten() {
                    let file = entry.file_name().to_string_lossy().to_lowercase();
                    if ordinary(&entry.path())
                        && ((entry.path().is_file()
                            && matches!(file.as_str(), "logoutput.log" | "errorlog.log"))
                            || (entry.path().is_dir()
                                && (matches!(
                                    file.as_str(),
                                    "config" | "cache" | "interop" | "unity-libs"
                                ) || fs::read_dir(entry.path())
                                    .is_ok_and(|mut d| d.next().is_none()))))
                    {
                        continue;
                    }
                    conflicts.push(json!(format!("BepInEx/{file}")))
                }
            } else if p.symlink_metadata().is_ok() {
                conflicts.push(json!(name));
            }
        }
        Ok(self.status(
            if !conflicts.is_empty() {
                "conflict"
            } else if !self.source.join("manifest.json").exists() {
                "bundleUnavailable"
            } else {
                "absent"
            },
            conflicts,
        ))
    }
    fn persist(&self) -> Result<(), String> {
        let dir = self.receipt.parent().unwrap();
        fs::create_dir_all(dir).map_err(err)?;
        let mut file = tempfile::NamedTempFile::new_in(dir).map_err(err)?;
        serde_json::to_writer(&mut file, &self.journal).map_err(err)?;
        file.as_file().sync_all().map_err(err)?;
        file.persist(&self.receipt).map_err(err)?;
        Ok(())
    }
    fn copy(&mut self, files: &[Value]) -> Result<(), String> {
        for (i, item) in files.iter().enumerate() {
            let target = safe(&self.root, &item["path"])?;
            let relative = target.strip_prefix(&self.root).map_err(err)?;
            let mut dirs = vec![PathBuf::from(META)];
            dirs.extend(
                relative
                    .parent()
                    .unwrap()
                    .ancestors()
                    .filter(|d| !d.as_os_str().is_empty())
                    .map(PathBuf::from)
                    .collect::<Vec<_>>()
                    .into_iter()
                    .rev(),
            );
            for dir in dirs {
                let path = self.root.join(&dir);
                if path.is_dir() {
                    continue;
                }
                fs::create_dir(&path).map_err(err)?;
                let id = identity(&path)?;
                if dir == Path::new(META) {
                    self.journal["metadataId"] = json!(id);
                }
                self.journal["directories"]
                    .as_array_mut()
                    .unwrap()
                    .push(json!({"name":dir.to_string_lossy().replace('\\',"/"),"id":id}));
                self.persist()?;
            }
            let source = safe(&self.source, &item["path"])?;
            let mut temp = tempfile::NamedTempFile::new_in(self.root.join(META)).map_err(err)?;
            std::io::copy(&mut fs::File::open(&source).map_err(err)?, &mut temp).map_err(err)?;
            temp.as_file().sync_all().map_err(err)?;
            #[cfg(unix)]
            fs::set_permissions(temp.path(), source.metadata().map_err(err)?.permissions())
                .map_err(err)?;
            if item["sha256"] != digest(temp.path())? {
                return Err(INVALID.into());
            }
            self.journal["files"][i]["id"] = json!(identity(temp.path())?);
            self.persist()?;
            temp.persist_noclobber(target).map_err(err)?;
        }
        self.journal["phase"] = json!("installed");
        self.persist()
    }
    fn manifest(&self) -> Result<Vec<Value>, String> {
        let data = read_json(&self.source.join("manifest.json"));
        let files = data["files"]
            .as_array()
            .filter(|v| !v.is_empty())
            .ok_or(INVALID)?;
        if data["version"] != 1
            || data["variant"] != self.variant
            || !files
                .iter()
                .any(|v| v["path"] == "BepInEx/plugins/Nola.GameUnity.dll")
        {
            return Err(INVALID.into());
        }
        Ok(files.clone())
    }
    // The exporter owns this temporary copy and discards it on failure. No live session or receipt.
    pub(super) fn install_offline(&self) -> Result<(), String> {
        let reuse = self
            .root
            .join("BepInEx/plugins/Nola.GameUnity.dll")
            .is_file();
        if self.root.join(CONFIG).exists() || (!reuse && self.check()?["status"] != "absent") {
            return Err(CONFLICT.into());
        }
        if self.variant == "il2cpp-x64" {
            let (version, hash) = offline_library(&inspect(&self.root)).ok_or(INVALID)?;
            let name = format!("{version}.zip");
            let target = safe(&self.root, &json!(format!("BepInEx/unity-libs/{name}")))?;
            let config = safe(&self.root, &json!("BepInEx/config/BepInEx.cfg"))?;
            let source = format!("UnityBaseLibrariesSource = {name}");
            let library = self
                .source
                .parent()
                .ok_or(INVALID)?
                .join("unity-libs")
                .join(name);
            copy_offline(&library, &target, &hash, reuse)?;
            if reuse {
                if !fs::read_to_string(&config)
                    .map_err(err)?
                    .lines()
                    .any(|l| l.trim() == source)
                {
                    return Err(CONFLICT.into());
                }
            } else {
                fs::create_dir_all(config.parent().ok_or(INVALID)?).map_err(err)?;
                writeln!(
                    fs::File::create_new(config).map_err(err)?,
                    "[IL2CPP]\n{source}"
                )
                .map_err(err)?;
            }
        }
        for item in self.manifest()? {
            let target = safe(&self.root, &item["path"])?;
            let source = safe(&self.source, &item["path"])?;
            copy_offline(
                &source,
                &target,
                item["sha256"].as_str().ok_or(INVALID)?,
                reuse,
            )?;
        }
        Ok(())
    }
    pub fn prepare(&mut self) -> Reply {
        let state = self.check()?;
        if state["status"] != "absent" {
            return Ok(state);
        }
        if running(&self.exe)? {
            return Err("unityGameRunning".into());
        }
        let files = self.manifest()?;
        for item in &files {
            if safe(&self.root, &item["path"])?.exists() {
                return Ok(self.status("conflict", vec![item["path"].clone()]));
            }
            if item["sha256"] != digest(&safe(&self.source, &item["path"])?)? {
                return Err(INVALID.into());
            }
        }
        self.journal = json!({"version":1,"phase":"preparing","variant":self.variant,"transaction":Uuid::new_v4(),"rootId":identity(&self.root)?,
            "executable":self.exe,"files":files,"directories":[],"configFiles":[]});
        self.persist()?;
        if let Err(reason) = self.copy(&files) {
            let _ = self.restore();
            return Err(reason);
        }
        self.check()
    }
    pub fn config(&mut self, value: Option<Value>) -> Result<(), String> {
        let path = safe(&self.root, &json!(CONFIG))?;
        let dir = path.parent().unwrap();
        if !path.exists() && value.is_none() {
            return Ok(());
        }
        if identity(dir)? != self.journal["metadataId"] {
            return Err(SESSION.into());
        }
        if path.exists()
            && !self.journal["configFiles"]
                .as_array()
                .into_iter()
                .flatten()
                .any(|f| owned(&path, f))
        {
            return Err(SESSION.into());
        }
        if let Some(value) = value {
            let mut file = tempfile::NamedTempFile::new_in(dir).map_err(err)?;
            file.write_all(value.to_string().as_bytes()).map_err(err)?;
            file.as_file().sync_all().map_err(err)?;
            let marker = json!({"id":identity(file.path())?,"sha256":digest(file.path())?});
            self.journal["configFiles"]
                .as_array_mut()
                .ok_or(SESSION)?
                .push(marker.clone());
            self.persist()?;
            if path.exists() {
                file.persist(&path).map_err(err)?;
            } else {
                file.persist_noclobber(&path).map_err(err)?;
            }
            self.journal["configFiles"] = json!([marker]);
        } else {
            fs::remove_file(path).map_err(err)?;
            self.journal["configFiles"] = json!([]);
        }
        self.persist()
    }
    pub fn restore(&mut self) -> Reply {
        if !self.journal.is_object() {
            return self.check();
        }
        if running(&self.exe)? {
            return Err("unityGameRunning".into());
        }
        if self.journal["rootId"] != identity(&self.root)? {
            return Err(CONFLICT.into());
        }
        let mut conflicts = vec![];
        match self.config(None) {
            Err(reason) if reason == SESSION => conflicts.push(json!(CONFIG)),
            result => result?,
        }
        self.journal["phase"] = json!("restoring");
        self.persist()?;
        for item in self.journal["files"].as_array().ok_or(CONFLICT)? {
            let path = safe(&self.root, &item["path"])?;
            if !path.exists() {
                continue;
            }
            if owned(&path, item) {
                fs::remove_file(&path).map_err(err)?;
            } else {
                conflicts.push(item["path"].clone())
            }
        }
        for dir in self.journal["directories"]
            .as_array()
            .ok_or(CONFLICT)?
            .iter()
            .rev()
        {
            let path = safe(&self.root, &dir["name"])?;
            if !path.exists() {
                continue;
            }
            if !path.is_dir() || dir["id"] != identity(&path)? {
                conflicts.push(dir["name"].clone());
                continue;
            }
            if let Err(e) = fs::remove_dir(&path) {
                if e.kind() != std::io::ErrorKind::DirectoryNotEmpty {
                    return Err(err(e));
                }
            }
        }
        if !conflicts.is_empty() {
            return Ok(self.status("partial", conflicts));
        }
        fs::remove_file(&self.receipt).map_err(err)?;
        self.journal = Value::Null;
        self.check()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put(root: &Path, name: &str, data: impl AsRef<[u8]>) {
        let path = root.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, data).unwrap();
    }

    fn open(root: &Path) -> Installation {
        Installation::open(
            &root.join("game"),
            &root.join("bundle"),
            &root.join("receipts"),
        )
        .unwrap()
        .unwrap()
    }

    fn fixture() -> (tempfile::TempDir, PathBuf) {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let game = root.join("game");
        let mut header = [0u8; 432];
        if cfg!(windows) {
            header[..2].copy_from_slice(b"MZ");
            header[60] = 128;
            header[128..130].copy_from_slice(b"PE");
            for (i, v) in [
                (132, 0x8664u16),
                (134, 1),
                (148, 240),
                (150, 0x22),
                (152, 0x20b),
            ] {
                header[i..i + 2].copy_from_slice(&v.to_le_bytes());
            }
            put(&game, "NolaFixture.exe", header);
            put(&game, "UnityPlayer.dll", "");
            put(&game, "NolaFixture_Data/Managed/Assembly-CSharp.dll", "");
            put(
                &game,
                "MonoBleedingEdge/EmbedRuntime/mono-2.0-bdwgc.dll",
                "",
            );
        } else if cfg!(target_os = "macos") {
            let app = game.join("NolaFixture.app/Contents");
            header[4..8].copy_from_slice(&0x01000007u32.to_le_bytes());
            put(&app, "MacOS/NolaFixture", header);
            put(&app, "Frameworks/UnityPlayer.dylib", "");
            put(&app, "Resources/Data/Managed/mscorlib.dll", "");
        } else {
            header[..5].copy_from_slice(b"\x7fELF\x02");
            header[18] = 62;
            put(&game, "NolaFixture.x86_64", header);
            put(&game, "UnityPlayer.so", "");
            put(&game, "NolaFixture_Data/Managed/mscorlib.dll", "");
        }
        put(&game, "save/user.sav", "keep");
        let variant = root.join("bundle/mono-x64");
        let files = [
            "winhttp.dll",
            "doorstop_config.ini",
            "BepInEx/plugins/Nola.GameUnity.dll",
        ]
        .map(|name| {
            put(&variant, name, name);
            json!({"path":name,"sha256":digest(&variant.join(name)).unwrap()})
        });
        put(
            &variant,
            "manifest.json",
            json!({"version":1,"variant":"mono-x64","files":files}).to_string(),
        );
        (temp, root)
    }

    #[test]
    fn install_rotate_session_and_restore_baseline() {
        let (_temp, root) = fixture();
        let game = root.join("game");
        let list = || {
            fs::read_dir(&game)
                .unwrap()
                .map(|entry| entry.unwrap().file_name())
                .collect::<std::collections::BTreeSet<_>>()
        };
        let baseline = list();
        assert_eq!(open(&root).prepare().unwrap()["status"], "installed");
        assert_eq!(open(&root).prepare().unwrap()["status"], "installed");
        let mut installation = open(&root);
        assert_eq!(installation.check().unwrap()["status"], "installed");
        installation.exe = std::env::current_exe().unwrap();
        for max in [100, 80] {
            installation
                .config(Some(json!({"maxCharacters":max})))
                .unwrap();
        }
        assert_eq!(read_json(&game.join(CONFIG))["maxCharacters"], 80);
        assert_eq!(installation.restore().unwrap_err(), "unityGameRunning");
        installation.config(None).unwrap();
        assert_eq!(open(&root).restore().unwrap()["status"], "absent");
        assert_eq!(list(), baseline);
        assert_eq!(
            fs::read_to_string(game.join("save/user.sav")).unwrap(),
            "keep"
        );
    }

    #[test]
    fn preserve_user_files_and_report_all_conflicts() {
        let (_temp, root) = fixture();
        let game = root.join("game");
        let mut installation = open(&root);
        installation.prepare().unwrap();
        installation
            .config(Some(json!({"maxCharacters":100})))
            .unwrap();
        put(&game, CONFIG, "external control file");
        assert_eq!(installation.config(None).unwrap_err(), SESSION);
        put(&game, "winhttp.dll", "user replacement");
        put(&game, "BepInEx/plugins/user.dll", "user plugin");
        let result = open(&root).restore().unwrap();
        assert_eq!(result["status"], "partial");
        assert_eq!(result["conflicts"], json!([CONFIG, "winhttp.dll"]));
        assert_eq!(
            fs::read_to_string(game.join(CONFIG)).unwrap(),
            "external control file"
        );
        assert_eq!(
            fs::read_to_string(game.join("winhttp.dll")).unwrap(),
            "user replacement"
        );
        assert_eq!(
            fs::read_to_string(game.join("BepInEx/plugins/user.dll")).unwrap(),
            "user plugin"
        );
        assert!(!game.join("BepInEx/plugins/Nola.GameUnity.dll").exists());
    }
}
