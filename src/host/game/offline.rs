//! Game paths come from the native picker, a native drag object, or the local command line.
use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use std::{
    collections::HashMap,
    io::{Read, Seek, SeekFrom, Write},
};
use tauri_plugin_opener::OpenerExt;
use tempfile::TempDir;

const READ_CHUNK: u64 = 1536 * 1024;
#[cfg(windows)]
const EXPORT_LAUNCHER: &str = "Play translated game.exe";
#[cfg(windows)]
mod drop;
#[cfg(windows)]
pub(crate) use drop::register_drop;
static SESSION: Mutex<Option<Project>> = Mutex::new(None);
static EXPORTED: std::sync::LazyLock<Mutex<HashMap<String, PathBuf>>> =
    std::sync::LazyLock::new(Default::default);

struct Project {
    id: String,
    root: PathBuf,
    exe: PathBuf,
    hashes: HashMap<String, String>,
    runtime: Option<&'static str>,
    files: HashMap<String, u64>,
    stage: Option<TempDir>,
    copy: Option<PathBuf>,
    launcher: String,
    player: Option<PathBuf>,
    play: bool,
    download: Option<ResourceRead>,
    upload: Option<(String, fs::File, u64)>,
    targets: HashMap<String, HashMap<usize, String>>,
}

struct ResourceRead {
    path: String,
    input: Box<dyn Read + Send>,
    position: u64,
    size: u64,
    hash: Sha256,
}

struct CustomFont {
    bytes: Vec<u8>,
    extension: String,
}

pub(super) fn linked(m: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        m.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    m.is_symlink()
}

fn resource(path: &str) -> bool {
    let name = path.to_ascii_lowercase();
    let ext = name.rsplit('.').next().unwrap_or("");
    let level = name
        .rsplit('/')
        .next()
        .unwrap_or_default()
        .strip_prefix("level");
    level.is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
        || matches!(
            ext,
            "assets"
                | "rpy"
                | "rpyc"
                | "ks"
                | "json"
                | "po"
                | "csv"
                | "tsv"
                | "tscn"
                | "scn"
                | "translation"
                | "rxdata"
                | "rvdata"
                | "rvdata2"
                | "utoc"
                | "wolf"
                | "mps"
                | "rbr"
                | "sgr"
                | "lmu"
                | "ldb"
                | "pck"
                | "pak"
                | "xp3"
                | "rpa"
                | "asar"
                | "nw"
                | "sgbpack"
                | "locres"
                | "uexp"
                | "rbpack"
                | "dts"
        )
        || matches!(
            name.as_str(),
            "nola-unity-missing.jsonl"
                | "nola-rgss-missing.jsonl"
                | "nola-unity.lang"
                | "nola-rgss.lang"
        )
        || name == "js/plugins.js"
        || name.ends_with("/js/plugins.js")
        || name.ends_with(".json.js")
        || name.ends_with("constants-stringtable.js")
        || name.ends_with("commonevent.dat")
        || name.ends_with("basicdata/game.dat")
        || (ext == "txt"
            && name
                .split('/')
                .any(|p| p == "scenes" || p == "streamingassets"))
}

fn bakin_prefix(file: &mut fs::File) -> Result<u64, String> {
    let mut header = [0u8; 16];
    file.read_exact(&mut header).map_err(err)?;
    let n = u64::from_le_bytes(header[8..].try_into().map_err(err)?);
    if !header.starts_with(b"BKNPAK\0\x01")
        || n < 32
        || n > file.metadata().map_err(err)?.len().saturating_sub(16)
    {
        return Err("invalidGameResource".into());
    }
    Ok(n + 16)
}

fn scan(root: &Path, choice_story: Option<&Path>) -> Result<HashMap<String, u64>, String> {
    let mut pending = vec![root.to_owned()];
    let mut files = HashMap::new();
    while let Some(dir) = pending.pop() {
        for entry in fs::read_dir(&dir).map_err(err)? {
            let path = entry.map_err(err)?.path();
            // A ChoiceScript web folder can contain several independent games.
            if dir == root
                && choice_story.is_some_and(|story| path != story)
                && !matches!(
                    path.extension().and_then(|s| s.to_str()),
                    Some("js" | "css")
                )
            {
                continue;
            }
            let meta = path.symlink_metadata().map_err(err)?;
            if linked(&meta) {
                continue;
            }
            if meta.is_dir() {
                if !(dir == root && choice_story.is_some_and(|story| path != story))
                    && path.file_name().is_some_and(|s| s != ".git")
                {
                    pending.push(path);
                }
            } else if meta.is_file() {
                let rel = path
                    .strip_prefix(root)
                    .map_err(err)?
                    .to_str()
                    .ok_or("invalidGamePath")?;
                if cfg!(unix) && rel.contains('\\') {
                    return Err("invalidGamePath".into());
                }
                files.insert(rel.replace('\\', "/"), meta.len());
            }
        }
    }
    Ok(files)
}

fn select(app: &AppHandle, folder: bool) -> Reply {
    let picker = app.dialog().file();
    let selection = if folder {
        picker.blocking_pick_folder()
    } else {
        #[cfg(windows)]
        let picker = picker.add_filter("Game", &["exe", "html", "rpy", "rpyc", "ldb"]);
        picker.blocking_pick_file()
    };
    match selection {
        Some(selection) => open_selection(app, selection.into_path().map_err(err)?),
        None => Ok(Value::Null),
    }
}

fn open_selection(app: &AppHandle, path: PathBuf) -> Reply {
    if path.is_dir() {
        // ChoiceScript stories share the runtime files in their parent folder.
        let entry = path.join("index.html");
        if !linked(&path.symlink_metadata().map_err(err)?)
            && entry.is_file()
            && path.join("scenes/startup.txt").is_file()
            && path.parent().is_some_and(|parent| {
                parent.join("scene.js").is_file() && parent.join("navigator.js").is_file()
            })
        {
            return prepare(app, entry, None, false);
        }
    }
    prepare(app, path, None, false)
}

// Consume a local batch request once. No paths or launch flags are accepted from a webview.
fn startup(app: &AppHandle) -> Reply {
    static TAKEN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    let mut args = std::env::args_os().skip(1);
    if args.next().as_deref() != Some(std::ffi::OsStr::new("--translate-game"))
        || TAKEN.swap(true, std::sync::atomic::Ordering::SeqCst)
    {
        return Ok(Value::Null);
    }
    let path = PathBuf::from(args.next().ok_or("invalidGamePath")?);
    let mut request = json!({"from":"auto","to":"zh","play":false});
    let mut only = Vec::new();
    let mut player = None;
    while let Some(option) = args.next() {
        if option == "--play" {
            request["play"] = json!(true);
            continue;
        }
        let value = args
            .next()
            .and_then(|v| v.into_string().ok())
            .filter(|v| !v.is_empty() && !v.starts_with("--"))
            .ok_or("invalidConfiguration")?;
        match option.to_str() {
            Some("--only") => only.push(value),
            Some("--from" | "--to") if language_code(&value) => {
                request[&option.to_string_lossy()[2..]] = json!(value)
            }
            Some("--model")
                if value
                    .strip_prefix("resource:")
                    .is_some_and(|s| s.len() <= 128 && s.split('.').all(crate::valid_id)) =>
            {
                request["model"] = json!(value)
            }
            Some("--player") if executable(Path::new(&value)) => {
                player = Some(PathBuf::from(value))
            }
            _ => return Err("invalidConfiguration".into()),
        }
    }
    if request["model"].is_null() {
        return Err("modelNotReady".into());
    }
    request["only"] = json!(only);
    request["game"] = prepare(app, path, player, request["play"] == true)?;
    Ok(request)
}

fn prepare(app: &AppHandle, path: PathBuf, player: Option<PathBuf>, play: bool) -> Reply {
    let folder = path.is_dir();
    let name = path
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or("invalidGamePath")?
        .to_ascii_lowercase();
    let renpy = (name.ends_with(".rpy") || name.ends_with(".rpyc"))
        && path
            .parent()
            .and_then(Path::file_name)
            .is_some_and(|d| d.eq_ignore_ascii_case("game"));
    let web = name == "index.html"
        || name.ends_with(".html")
            && path.with_extension("wasm").is_file()
            && path.with_extension("js").is_file();
    if !path.is_absolute()
        || (!folder
            && !(path.is_file() && (executable(&path) || renpy || web || name == "rpg_rt.ldb")))
        || (folder && play)
        || linked(&path.symlink_metadata().map_err(err)?)
    {
        return Err("invalidExecutable".into());
    }
    let story = path.parent().ok_or("invalidGamePath")?;
    let choice = !folder
        && name == "index.html"
        && story.join("scenes/startup.txt").is_file()
        && story
            .parent()
            .is_some_and(|p| p.join("scene.js").is_file() && p.join("navigator.js").is_file());
    // Unreal's actual game executable lives below the project and its shared Engine folder.
    let shipping_root = path.ancestors().nth(4).filter(|root| {
        name.ends_with("-win64-shipping.exe")
            && story.ends_with("Binaries/Win64")
            && root.join("Engine").is_dir()
            && story
                .ancestors()
                .nth(2)
                .is_some_and(|p| p.join("Content").is_dir())
    });
    let root = if folder {
        path.clone()
    } else {
        shipping_root
            .or_else(|| path.ancestors().nth(if renpy || choice { 2 } else { 1 }))
            .ok_or("invalidGamePath")?
            .to_owned()
    };
    if root.parent().is_none()
        || linked(&root.symlink_metadata().map_err(err)?)
        || [
            app.path().home_dir(),
            app.path().desktop_dir(),
            app.path().download_dir(),
            app.path().document_dir(),
        ]
        .into_iter()
        .flatten()
        .any(|dir| dir == root)
        || std::env::var_os("SystemRoot").is_some_and(|v| root.starts_with(v))
    {
        return Err("invalidGamePath".into());
    }
    let files = scan(&root, choice.then_some(story))?;
    let exe = PathBuf::from(
        path.strip_prefix(&root)
            .map_err(err)?
            .to_str()
            .ok_or("invalidGamePath")?
            .replace('\\', "/"),
    );
    if !folder && !files.contains_key(exe.to_str().ok_or("invalidExecutable")?) {
        return Err("invalidExecutable".into());
    }
    #[cfg(windows)]
    let (files, exe) = {
        let mut files = files;
        let mut exe = exe;
        if files.contains_key("Nola Game/launch.txt")
            || files.contains_key("Nola EasyRPG/launch.txt")
        {
            // Ignore previously exported launchers even when the user renamed them.
            let (size, hash) = component::file_info(app, "game-easyrpg/Launcher.exe")?;
            files.retain(|path, len| {
                if *len == size
                    && !path.contains('/')
                    && path.to_ascii_lowercase().ends_with(".exe")
                    && digest(&root.join(path)).is_ok_and(|value| value == hash)
                {
                    if Path::new(path) == exe {
                        exe.clear();
                    }
                    return false;
                }
                true
            });
        }
        (files, exe)
    };
    super::offline_web::stop();
    let id = Uuid::new_v4().to_string();
    let resources = files
        .iter()
        .filter(|(k, _)| {
            resource(k)
                || k.ends_with("fonts/SourceHanSansCN-Regular.ttf")
                || k.ends_with(".csv.import")
                || k.ends_with(".tsv.import")
                || k.rsplit_once('.').is_some_and(|(_, ext)| {
                    matches!(
                        ext.to_ascii_lowercase().as_str(),
                        "ucas" | "sig" | "rgssad" | "rgss2a" | "rgss3a"
                    )
                })
        })
        .map(|(path, size)| json!({ "path":path, "size":size }))
        .collect::<Vec<_>>();
    let pages = web_entries(&files, &exe);
    let has_gui = files.contains_key("game/gui.rpy");
    let compiled = files.contains_key("game/gui.rpyc")
        || files
            .keys()
            .any(|key| key.starts_with("game/") && key.ends_with(".rpa"));
    let runtime = if cfg!(windows) && rgss_name(&files).is_some() {
        Some("rgss")
    } else if super::unity::supports_offline(&root) {
        Some("unity")
    } else {
        None
    };
    let answer = json!({
        "runtime":runtime,
        "id":id,"outputParent":root.parent(),"name":root.file_name().and_then(|s|s.to_str()),"files":resources,
        "customFont":runtime == Some("rgss") || has_gui || compiled || !pages.is_empty() || files.keys().any(|name| {
            name.rsplit('/').next().is_some_and(|name| name.eq_ignore_ascii_case("rpg_rt.ldb"))
                || is_unreal_font(name)
        }),
        "fontSize":runtime == Some("rgss") || has_gui || pages.iter().any(|page| adjustable_web_text(page, &files))
    });
    let mut hashes = HashMap::new();
    if !folder {
        hashes.insert(
            exe.to_str().ok_or("invalidExecutable")?.to_owned(),
            digest(&path)?,
        );
    }
    *SESSION.lock().map_err(err)? = Some(Project {
        id,
        root,
        exe,
        files,
        hashes,
        runtime,
        stage: None,
        copy: None,
        launcher: String::new(),
        player,
        play,
        download: None,
        upload: None,
        targets: HashMap::new(),
    });
    Ok(answer)
}

fn rgss_name(files: &HashMap<String, u64>) -> Option<&str> {
    let mut names = files.keys().filter_map(|path| {
        let (name, ext) = path.rsplit_once('.')?;
        if name.is_empty() || name.contains('/') || !ext.eq_ignore_ascii_case("ini") {
            return None;
        }
        let packed = files.keys().any(|path| {
            path.rsplit_once('.').is_some_and(|(stem, extension)| {
                name.eq_ignore_ascii_case(stem)
                    && matches!(
                        extension.to_ascii_lowercase().as_str(),
                        "rgssad" | "rgss2a" | "rgss3a"
                    )
            })
        });
        let loose = name.eq_ignore_ascii_case("game")
            && files.keys().any(|path| {
                matches!(
                    path.to_ascii_lowercase().as_str(),
                    "data/scripts.rxdata" | "data/scripts.rvdata" | "data/scripts.rvdata2"
                )
            });
        (packed || loose).then_some(name)
    });
    let name = names.next()?;
    names.next().is_none().then_some(name)
}

fn wolf_code_page(path: &Path) -> Result<Option<u8>, String> {
    let mut header = [0; 32];
    let mut file = fs::File::open(path).map_err(err)?;
    if file.metadata().map_err(err)?.len() < header.len() as u64 {
        return Ok(None);
    }
    file.read_exact(&mut header).map_err(err)?;
    Ok(header.starts_with(b"\0W\0\0OL\0FM\0").then_some(header[31]))
}

// Legacy WOLF reads filenames in the same code page as dialogue. Keep the filenames
// on disk and rewrite only full, length-prefixed references to files that exist.
fn wolf_reference_encoding(
    stage: &Path,
    files: &HashMap<String, u64>,
    root: &str,
) -> Result<(), String> {
    use encoding_rs::{GBK, SHIFT_JIS};
    let mut names = HashMap::new();
    for name in files.keys().filter_map(|file| file.strip_prefix(root)) {
        if name.is_ascii() || name.to_ascii_lowercase().contains("autobackup") {
            continue;
        }
        for path in [name.to_owned(), name.replace('/', "\\")] {
            let (old, _, invalid) = SHIFT_JIS.encode(&path);
            let (new, _, missing) = GBK.encode(&path);
            if !invalid && !missing && old.len() == new.len() && old != new {
                names.insert(old.into_owned(), new.into_owned());
            }
        }
    }
    if names.is_empty() {
        return Ok(());
    }
    let lengths: std::collections::HashSet<_> = names.keys().map(|key| key.len() + 1).collect();
    for rel in files.keys() {
        let Some(name) = rel.strip_prefix(root) else {
            continue;
        };
        let name = name.to_ascii_lowercase();
        if !(name.starts_with("mapdata/") && name.ends_with(".mps")
            || matches!(
                name.as_str(),
                "basicdata/game.dat"
                    | "basicdata/commonevent.dat"
                    | "basicdata/cdatabase.dat"
                    | "basicdata/database.dat"
                    | "basicdata/sysdatabase.dat"
                    | "basicdata/tilesetdata.dat"
            ))
        {
            continue;
        }
        let path = stage.join(rel);
        let mut data = fs::read(&path).map_err(err)?;
        let legacy_map = data.starts_with(&[0; 10])
            && data.get(10..20) == Some(b"WOLFM\0\0\0\0\0")
            && data.get(20..24) == Some(&100u32.to_le_bytes());
        if !(data.starts_with(b"\0W\0\0OL\0FM\0")
            || data.starts_with(b"\0W\0\0OL\0FC\0\x8f")
            || legacy_map)
        {
            continue;
        }
        let mut changed = false;
        let mut pos = 0;
        while pos + 4 < data.len() {
            let start = pos + 4;
            let len = u32::from_le_bytes(data[pos..start].try_into().unwrap()) as usize;
            pos += 1;
            if len < 2
                || len > data.len() - start
                || data[start + len - 1] != 0
                || !lengths.contains(&len)
            {
                continue;
            }
            let field = &mut data[start..start + len - 1];
            if let Some(value) = names.get(&*field) {
                field.copy_from_slice(value);
                changed = true;
                pos = start + len;
            }
        }
        if changed {
            fs::write(path, data).map_err(err)?;
        }
    }
    Ok(())
}

#[cfg(windows)]
fn rgss_rtp(local: Option<&Path>, value: &str) -> Option<PathBuf> {
    use winreg::{enums::*, RegKey};

    let (family, package) = match value.trim().to_ascii_lowercase().as_str() {
        "rpgvxace" => ("RGSS3", "RPGVXAce"),
        "rpgvx" => ("RGSS2", "RPGVX"),
        "standard" => ("RGSS", "Standard"),
        _ => return None,
    };
    // The original players are 32-bit, including on 64-bit Windows.
    let key = format!(r"SOFTWARE\Enterbrain\{family}\RTP");
    for hive in [HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER] {
        let root = RegKey::predef(hive);
        for view in [KEY_WOW64_32KEY, KEY_WOW64_64KEY] {
            if let Ok(dir) = root
                .open_subkey_with_flags(&key, KEY_READ | view)
                .and_then(|key| key.get_value::<std::ffi::OsString, _>(package))
            {
                let path = PathBuf::from(dir);
                if path.is_absolute() && path.is_dir() {
                    return Some(path);
                }
            }
        }
    }
    ["ProgramFiles(x86)", "ProgramFiles"]
        .into_iter()
        .filter_map(std::env::var_os)
        .map(|base| {
            PathBuf::from(base)
                .join("Common Files/Enterbrain")
                .join(family)
                .join(package)
        })
        .chain(local.map(|base| base.join("RTP").join(package)))
        .find(|path| path.is_dir())
}

#[cfg(windows)]
fn install_rgss(
    app: &AppHandle,
    stage: &Path,
    name: &str,
    family: &str,
    font: Option<&CustomFont>,
    chinese: bool,
    scale: u64,
) -> Result<ExportEntry, String> {
    let assets = bundle(app, "game-rgss")?;
    let runtime = stage.join("Nola RGSS");
    fs::create_dir(&runtime).map_err(err)?;
    for file in ["mkxp-z.i686.exe", "LICENSE.txt", "Source.txt"] {
        fs::copy(assets.join(file), runtime.join(file)).map_err(err)?;
    }
    fs::write(runtime.join("rgss.rb"), include_bytes!("rgss.rb")).map_err(err)?;
    let default = if chinese && font.is_none() {
        ["Noto Sans SC", "Source Han Sans SC", "Noto Sans CJK SC"]
            .into_iter()
            .find_map(|name| system_font(name).ok().map(|font| (name, font)))
    } else {
        None
    };
    if let Some((name, font)) = default
        .as_ref()
        .map(|(name, font)| (*name, font))
        .or_else(|| font.map(|font| (family, font)))
    {
        let fonts = stage.join("Fonts");
        fs::create_dir_all(&fonts).map_err(err)?;
        let path = fonts.join(format!("Nola-RGSS.{}", font.extension));
        fs::File::create_new(path)
            .map_err(err)?
            .write_all(&font.bytes)
            .map_err(err)?;
        // Some variable fonts expose their thinnest face to the RGSS renderer.
        let thin = default.is_some()
            && ttf_parser::Face::parse(&font.bytes, 0)
                .is_ok_and(|face| face.weight().to_number() < 300);
        let setting = if thin {
            format!("{name}\nbold")
        } else {
            name.to_owned()
        };
        fs::write(runtime.join("font.txt"), setting).map_err(err)?;
    }
    // Use an already installed, matching RTP when the project depends on its assets.
    let ini = fs::read(stage.join(format!("{name}.ini"))).map_err(err)?;
    let local = app.path().app_local_data_dir().ok();
    let mut rtp = Vec::new();
    for line in String::from_utf8_lossy(&ini).lines() {
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        if !matches!(
            key.trim().to_ascii_lowercase().as_str(),
            "rtp" | "rtp1" | "rtp2" | "rtp3"
        ) {
            continue;
        }
        if let Some(path) = rgss_rtp(local.as_deref(), value) {
            if !rtp.contains(&path) {
                rtp.push(path);
            }
        }
    }
    let config = json!({
        "RTP":rtp,
        "gameFolder": "..",
        "execName": name,
        "renderer": 2,
        "allowSymlinks": false,
        "preloadScript": ["Nola RGSS/rgss.rb"],
        "fontScale": scale as f64 / 100.0,
    });
    fs::write(
        runtime.join("mkxp.json"),
        serde_json::to_vec(&config).map_err(err)?,
    )
    .map_err(err)?;
    Ok(ExportEntry::Native(
        "Nola RGSS/mkxp-z.i686.exe".into(),
        vec![],
    ))
}

fn language_code(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 20
        && s.as_bytes()[0].is_ascii_alphabetic()
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

// LCF databases and maps are translated by language overlays, never by rewriting originals.
fn overlay(name: &str, hashes: &HashMap<String, String>) -> bool {
    if name == "game/nola-translations.json" {
        return hashes.keys().any(|key| {
            let key = key.to_ascii_lowercase();
            key.starts_with("game/") && (key.ends_with(".rpyc") || key.ends_with(".rpa"))
        });
    }
    let Some((dir, file)) = name.rsplit_once('/') else {
        return false;
    };
    let Some((dir, lang)) = dir.rsplit_once('/') else {
        return false;
    };
    if !language_code(lang) || !dir.ends_with("Language") || !file.ends_with(".po") {
        return false;
    }
    let base = dir.trim_end_matches("Language");
    if !base.is_empty() && !base.ends_with('/') {
        return false;
    }
    let original = match file {
        "RPG_RT.ldb.common.po" | "RPG_RT.ldb.po" => "RPG_RT.ldb".into(),
        _ if file.to_lowercase().starts_with("map") => format!("{}.lmu", &file[..file.len() - 3]),
        _ => file.to_owned(),
    };
    let source = format!("{base}{original}");
    hashes.keys().any(|k| k.eq_ignore_ascii_case(&source))
}

fn web_entries(files: &HashMap<String, u64>, entry: &Path) -> Vec<String> {
    let entry = if entry
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("html"))
    {
        entry.to_owned()
    } else {
        entry.parent().unwrap_or(Path::new("")).join("index.html")
    };
    let entry = entry.to_string_lossy().replace('\\', "/");
    let mut pages: Vec<_> = files
        .keys()
        .filter(|name| {
            matches!(name.as_str(), "index.html" | "www/index.html")
                || entry == name.as_str()
                || name.strip_suffix(".html").is_some_and(|stem| {
                    files.contains_key(&format!("{stem}.wasm"))
                        && files.contains_key(&format!("{stem}.js"))
                })
                || name
                    .strip_suffix("/index.html")
                    .is_some_and(|dir| files.contains_key(&format!("{dir}/scenes/startup.txt")))
        })
        .cloned()
        .collect();
    pages.sort();
    pages
}

fn adjustable_web_text(page: &str, files: &HashMap<String, u64>) -> bool {
    let base = page.strip_suffix("index.html").unwrap_or("");
    files.contains_key(&format!("{base}scenes/startup.txt"))
        || files.contains_key(&format!("{base}tyrano/tyrano.js"))
}

fn put_font(dir: &Path, font: &CustomFont) -> Result<String, String> {
    let name = format!("nola-translation-font.{}", font.extension);
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(dir.join(&name))
        .map_err(err)?;
    file.write_all(&font.bytes).map_err(err)?;
    Ok(name)
}

fn is_unreal_font(name: &str) -> bool {
    name.to_ascii_lowercase().ends_with(".ufont") && !name.ends_with("/DroidSansFallback.ufont")
}

fn apply_resource_fonts(
    dir: &Path,
    files: &HashMap<String, u64>,
    font: &CustomFont,
    language: &str,
) -> Result<(), String> {
    for name in files.keys() {
        let path = Path::new(name);
        let Some(file) = path.file_name().and_then(|file| file.to_str()) else {
            continue;
        };
        let Some(parent) = path.parent() else {
            continue;
        };
        if file.eq_ignore_ascii_case("rpg_rt.ldb") {
            let translation = dir.join(parent).join("Language").join(language);
            if translation.is_dir() {
                let fonts = translation.join("Font");
                fs::create_dir_all(&fonts).map_err(err)?;
                for name in ["Font", "Font2"] {
                    fs::write(
                        fonts.join(format!("{name}.{}", font.extension)),
                        &font.bytes,
                    )
                    .map_err(err)?;
                }
            }
        }
        let pixel = file.eq_ignore_ascii_case("project.json");
        let system = file.eq_ignore_ascii_case("system.json");
        if !(pixel || system)
            || !parent
                .file_name()
                .is_some_and(|name| name.eq_ignore_ascii_case("data"))
        {
            continue;
        }
        let project = dir.join(path);
        let Ok(text) = fs::read_to_string(&project) else {
            continue;
        };
        let name = format!("NolaTranslation.{}", font.extension);
        let fonts = dir
            .join(parent.parent().ok_or("invalidGamePath")?)
            .join("fonts");
        if pixel && text.contains(r#""fontName":"NolaTranslation""#) {
            fs::create_dir_all(&fonts).map_err(err)?;
            fs::write(fonts.join(name), &font.bytes).map_err(err)?;
        } else if system {
            let Ok(mut data) = serde_json::from_str::<Value>(text.trim_start_matches('\u{feff}'))
            else {
                continue;
            };
            let Some(advanced) = data["advanced"].as_object_mut() else {
                continue;
            };
            if !advanced
                .get("mainFontFilename")
                .is_some_and(Value::is_string)
            {
                continue;
            }
            advanced.insert("mainFontFilename".into(), json!(name));
            if advanced
                .get("numberFontFilename")
                .is_some_and(Value::is_string)
            {
                advanced.insert("numberFontFilename".into(), json!(name));
            }
            fs::create_dir_all(&fonts).map_err(err)?;
            fs::write(fonts.join(name), &font.bytes).map_err(err)?;
            fs::write(project, serde_json::to_vec(&data).map_err(err)?).map_err(err)?;
        }
    }
    Ok(())
}

// Only touch recognized layout files in the staged copy.
fn apply_fonts(
    dir: &Path,
    files: &HashMap<String, u64>,
    entry: &Path,
    chinese: bool,
    custom: Option<&CustomFont>,
    size: u64,
) -> Result<(), String> {
    // Some cooked Unreal games keep standalone font faces alongside a CJK fallback.
    let fallback = files.keys().find(|name| {
        chinese && name.ends_with("Engine/Content/EngineFonts/Faces/DroidSansFallback.ufont")
    });
    let fallback_font = if let Some(fallback) = fallback.filter(|_| custom.is_none()) {
        let fallback = dir.join(fallback);
        let font = fs::read(&fallback).map_err(err)?;
        ttf_parser::Face::parse(&font, 0)
            .is_ok_and(|f| f.glyph_index('中').is_some())
            .then_some(font)
    } else {
        None
    };
    if let Some(font) = custom
        .map(|font| font.bytes.as_slice())
        .or(fallback_font.as_deref())
    {
        for rel in files.keys() {
            if !is_unreal_font(rel) {
                continue;
            }
            let path = dir.join(rel);
            let bytes = fs::read(&path).map_err(err)?;
            let Ok(face) = ttf_parser::Face::parse(&bytes, 0) else {
                continue;
            };
            if (custom.is_some() || face.glyph_index('中').is_none())
                && "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
                    .chars()
                    .all(|c| face.glyph_index(c).is_some())
            {
                fs::write(path, font).map_err(err)?;
            }
        }
    }
    for page in web_entries(files, entry) {
        let resize = size != 100 && adjustable_web_text(&page, files);
        if !chinese && custom.is_none() && !resize {
            continue;
        }
        let html = dir.join(&page);
        if !html.is_file() {
            continue;
        }
        let Ok(mut body) = fs::read_to_string(&html) else {
            continue;
        };
        let Some(pos) = body.to_ascii_lowercase().find("</head>") else {
            continue;
        };
        if body.contains("nola-cjk") {
            continue;
        }
        let mut style = String::from("<style id=\"nola-cjk\">");
        if let Some(font) = custom {
            let name = put_font(html.parent().ok_or("invalidGamePath")?, font)?;
            for family in ["GameFont", "rmmz-mainfont", "rmmz-numberfont", "NolaCJK"] {
                style.push_str(&format!(
                    "@font-face{{font-family:{family};src:url('{name}')}}"
                ));
            }
        } else if chinese {
            for family in ["GameFont", "rmmz-mainfont", "rmmz-numberfont", "NolaCJK"] {
                style.push_str(&format!("@font-face{{font-family:{family};src:local('Microsoft YaHei'),local('Noto Sans CJK SC'),local('PingFang SC');unicode-range:U+3000-303F,U+3400-9FFF,U+FF00-FFEF}}"));
            }
        }
        if custom.is_some() {
            style.push_str("body,.message_inner,#text{font-family:NolaCJK,system-ui,sans-serif}");
        } else if chinese {
            style.push_str(
                ":where(body,.message_inner,#text){font-family:NolaCJK,system-ui,sans-serif}",
            );
        }
        if resize {
            style.push_str(&format!("#text,.message_inner{{font-size:{size}%}}"));
        }
        style.push_str("</style>");
        body.insert_str(pos, &style);
        fs::write(html, body).map_err(err)?;
    }
    let gui = dir.join("game/gui.rpy");
    if !gui.is_file() && dir.join("game/nola-translations.json").is_file() {
        let game = dir.join("game");
        if let Some(font) = custom {
            put_font(&game, font)?;
        } else if let Some(font) = chinese.then(chinese_font).flatten() {
            let ext = font
                .extension()
                .and_then(|x| x.to_str())
                .ok_or("invalidFont")?;
            let mut out = fs::File::create_new(game.join(format!("nola-translation-font.{ext}")))
                .map_err(err)?;
            std::io::copy(&mut fs::File::open(font).map_err(err)?, &mut out).map_err(err)?;
        }
        return Ok(());
    }
    if !gui.is_file() {
        return Ok(());
    }
    let Ok(mut text) = fs::read_to_string(&gui) else {
        return Ok(());
    };
    let latin = regex::Regex::new(r#"(?m)^(\s*define\s+gui\.(?:text|name_text|interface_text|button_text|choice_button_text)_font\s*=\s*)["'](?:DejaVuSans|LiberationSans|Roboto-Regular|OpenSans-Regular)\.ttf["']"#).map_err(err)?;
    if let Some(font) = custom {
        let family = regex::Regex::new(r#"(?m)^([\t ]*define[\t ]+gui\.(?:text|name_text|interface_text|button_text|choice_button_text)_font[\t ]*=[\t ]*)("[^"\r\n]+"|'[^'\r\n]+')([\t ]*(?:#[^\r\n]*)?\r?$)"#).map_err(err)?;
        if family.is_match(&text) {
            let name = put_font(&dir.join("game"), font)?;
            text = family
                .replace_all(&text, format!("${{1}}\"{name}\"${{3}}"))
                .into_owned();
        }
    } else if let Some(path) = (chinese && latin.is_match(&text))
        .then(chinese_font)
        .flatten()
    {
        let ext = path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase();
        if !matches!(ext.as_str(), "ttf" | "otf") {
            return Ok(());
        }
        let name = format!("nola-cjk.{ext}");
        let target = dir.join("game").join(&name);
        if !target.exists() {
            fs::copy(path, target).map_err(err)?;
            text = latin
                .replace_all(&text, format!("${{1}}\"{name}\""))
                .into_owned();
        }
    }
    if size != 100 {
        let sizes = regex::Regex::new(r"(?m)^([\t ]*define[\t ]+gui\.(?:text|name_text|interface_text|button_text|choice_button_text)_size[\t ]*=[\t ]*)([1-9][0-9]{0,3})([\t ]*(?:#[^\r\n]*)?\r?$)").map_err(err)?;
        text = sizes
            .replace_all(&text, |part: &regex::Captures| {
                let scaled = (part[2].parse::<u64>().unwrap_or(1) * size + 50) / 100;
                format!("{}{}{}", &part[1], scaled.max(1), &part[3])
            })
            .into_owned();
    }
    fs::write(gui, text).map_err(err)?;
    Ok(())
}

fn chinese_font() -> Option<PathBuf> {
    let mut db = fontdb::Database::new();
    db.load_system_fonts();
    db.faces()
        .filter(|face| {
            face.index == 0
                && face.families.iter().any(|(name, _)| {
                    matches!(
                        name.as_str(),
                        "Noto Sans SC" | "Noto Sans CJK SC" | "Source Han Sans SC"
                    )
                })
        })
        .filter_map(|face| match &face.source {
            fontdb::Source::File(path)
                if path.extension().is_some_and(|ext| {
                    ext.eq_ignore_ascii_case("ttf") || ext.eq_ignore_ascii_case("otf")
                }) =>
            {
                Some((
                    path.extension()
                        .is_some_and(|ext| ext.eq_ignore_ascii_case("otf")),
                    face.weight.0.abs_diff(400),
                    path.clone(),
                ))
            }
            _ => None,
        })
        .min()
        .map(|(_, _, path)| path)
}

fn opentype_checksum(data: &[u8]) -> u32 {
    data.chunks_exact(4).fold(0u32, |sum, word| {
        sum.wrapping_add(u32::from_be_bytes([word[0], word[1], word[2], word[3]]))
    })
}

fn standalone_font(data: &[u8], index: u32) -> Option<CustomFont> {
    let face = ttf_parser::Face::parse(data, index).ok()?;
    let raw = face.raw_face();
    let otf = [*b"CFF ", *b"CFF2"]
        .iter()
        .any(|tag| raw.table(ttf_parser::Tag::from_bytes(tag)).is_some());
    let extension = if otf { "otf" } else { "ttf" }.to_owned();
    if ttf_parser::fonts_in_collection(data).is_none() {
        return Some(CustomFont {
            bytes: data.to_vec(),
            extension,
        });
    }

    // The game loaders need a standalone face. Collection table offsets are relative to the TTC.
    let count = raw.table_records.len();
    let power = 1u16 << count.checked_ilog2()?;
    let search_range = power.checked_mul(16)?;
    let mut bytes = Vec::with_capacity(12 + usize::from(count) * 16);
    bytes.extend(if otf { *b"OTTO" } else { [0, 1, 0, 0] });
    for field in [
        count,
        search_range,
        power.ilog2() as u16,
        count.checked_mul(16)? - search_range,
    ] {
        bytes.extend(field.to_be_bytes());
    }
    bytes.resize(12 + usize::from(count) * 16, 0);
    let mut adjustment = None;
    for (i, record) in raw.table_records.into_iter().enumerate() {
        let table = raw.table(record.tag)?;
        let offset = bytes.len();
        let unpadded = offset.checked_add(table.len())?;
        let end = unpadded.checked_next_multiple_of(4)?;
        if end > u32::MAX as usize {
            return None;
        }
        bytes.extend(table);
        bytes.resize(end, 0);
        if record.tag.to_bytes() == *b"head" {
            bytes.get_mut(offset + 8..offset + 12)?.fill(0);
            adjustment = Some(offset + 8);
        }
        let checksum = opentype_checksum(&bytes[offset..end]);
        let row = 12 + i * 16;
        bytes[row..row + 4].copy_from_slice(&record.tag.to_bytes());
        bytes[row + 4..row + 8].copy_from_slice(&checksum.to_be_bytes());
        bytes[row + 8..row + 12].copy_from_slice(&(offset as u32).to_be_bytes());
        bytes[row + 12..row + 16].copy_from_slice(&(table.len() as u32).to_be_bytes());
    }
    let adjustment = adjustment?;
    let checksum = 0xB1B0AFBAu32.wrapping_sub(opentype_checksum(&bytes));
    bytes[adjustment..adjustment + 4].copy_from_slice(&checksum.to_be_bytes());
    ttf_parser::Face::parse(&bytes, 0).ok()?;
    Some(CustomFont { bytes, extension })
}

fn system_font(family: &str) -> Result<CustomFont, String> {
    let mut db = fontdb::Database::new();
    db.load_system_fonts();
    let id = db
        .query(&fontdb::Query {
            families: &[fontdb::Family::Name(family)],
            ..fontdb::Query::default()
        })
        .ok_or("invalidGameFont")?;
    db.with_face_data(id, standalone_font)
        .flatten()
        .ok_or_else(|| "invalidGameFont".into())
}

fn easyrpg_projects(stage: &Path, files: &HashMap<String, u64>, language: &str) -> Vec<PathBuf> {
    let mut projects: Vec<_> = files
        .keys()
        .filter_map(|name| {
            let path = Path::new(name);
            if !path.file_name()?.eq_ignore_ascii_case("rpg_rt.ldb") {
                return None;
            }
            let project = path.parent()?;
            let catalogs = stage.join(project).join("Language").join(language);
            fs::read_dir(catalogs)
                .ok()?
                .filter_map(Result::ok)
                .any(|entry| {
                    entry
                        .path()
                        .extension()
                        .is_some_and(|ext| ext.eq_ignore_ascii_case("po"))
                })
                .then(|| project.to_path_buf())
        })
        .collect();
    projects.sort();
    projects
}

fn easyrpg_metadata(directory: &Path, language: &str) -> Result<(), String> {
    let path = directory.join("Language").join(language).join("Meta.ini");
    if path.is_file() {
        return Ok(());
    }
    let (name, code, term) = match language {
        "zh" => ("简体中文", "zh_CN", "语言"),
        "zh-Hant" => ("繁體中文", "zh_TW", "語言"),
        "ja" => ("日本語", "ja_JP", "言語"),
        "ko" => ("한국어", "ko_KR", "언어"),
        "ru" => ("Русский", "ru_RU", "Язык"),
        _ => (language, language, "Language"),
    };
    fs::write(
        path,
        format!("[Language]\r\nName={name}\r\nCode={code}\r\nTerm={term}\r\n"),
    )
    .map_err(err)
}

#[cfg(windows)]
fn easyrpg_launcher(
    app: &AppHandle,
    directory: &Path,
    launcher_name: &str,
    project: &Path,
    language: &str,
    encoding: &str,
) -> Result<(), String> {
    let assets = bundle(app, "game-easyrpg")?;
    let name = project
        .to_str()
        .filter(|name| !name.contains(['\r', '\n']))
        .ok_or("invalidGamePath")?;
    let project = if name.is_empty() { "." } else { name };
    let encoding = match encoding {
        "utf-8" => "UTF-8",
        "shift_jis" => "CP932",
        "gbk" => "CP936",
        "big5" => "CP950",
        "euc-kr" => "CP949",
        "windows-1251" => "CP1251",
        "windows-1252" => "CP1252",
        _ => "",
    };
    let runtime = directory.join("Nola EasyRPG");
    fs::create_dir(&runtime).map_err(err)?;
    for name in ["Player.exe", "COPYING", "Source.txt"] {
        fs::copy(assets.join(name), runtime.join(name)).map_err(err)?;
    }
    fs::write(
        runtime.join("launch.txt"),
        format!("{language}\n{project}\n{encoding}\n"),
    )
    .map_err(err)?;
    let mut launcher = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(directory.join(launcher_name))
        .map_err(err)?;
    std::io::copy(
        &mut fs::File::open(assets.join("Launcher.exe")).map_err(err)?,
        &mut launcher,
    )
    .map_err(err)?;
    Ok(())
}

#[cfg(windows)]
enum ExportEntry {
    Native(PathBuf, Vec<String>),
    Web(PathBuf),
    RenPy(PathBuf, PathBuf),
}

#[cfg(windows)]
fn inferred_executable(files: &HashMap<String, u64>) -> Option<PathBuf> {
    let executables: Vec<_> = files
        .keys()
        .filter(|path| {
            let name = path.rsplit('/').next().unwrap_or(path).to_ascii_lowercase();
            name.ends_with(".exe")
                && !name.ends_with(".console.exe")
                && !matches!(name.as_str(), "config.exe" | "settings.exe" | "options.exe")
                && !["crash", "unins", "setup", "redist", "play translated game"]
                    .iter()
                    .any(|prefix| name.starts_with(prefix))
        })
        .collect();
    let single = |candidates: Vec<&String>| match candidates.as_slice() {
        [candidate] => Some(PathBuf::from(candidate.as_str())),
        _ => None,
    };
    let unity: Vec<_> = executables
        .iter()
        .copied()
        .filter(|name| {
            let prefix = name
                .strip_suffix(".exe")
                .or_else(|| name.strip_suffix(".EXE"))
                .unwrap_or(name);
            let data = format!("{prefix}_Data/");
            files.keys().any(|path| path.starts_with(&data))
        })
        .collect();
    if let Some(path) = single(unity) {
        return Some(path);
    }
    let top = executables
        .iter()
        .copied()
        .filter(|path| !path.contains('/'))
        .collect();
    single(top).or_else(|| {
        single(
            executables
                .into_iter()
                .filter(|path| {
                    path.to_ascii_lowercase().ends_with("-win64-shipping.exe")
                        && path.to_ascii_lowercase().contains("/binaries/win64/")
                })
                .collect(),
        )
    })
}

#[cfg(windows)]
fn write_export_launcher(
    app: &AppHandle,
    dir: &Path,
    launcher_name: &str,
    config: &[&str],
) -> Result<(), String> {
    if config.iter().any(|line| line.contains(['\r', '\n'])) {
        return Err("invalidGamePath".into());
    }
    let runtime = dir.join("Nola Game");
    fs::create_dir(&runtime).map_err(err)?;
    fs::write(runtime.join("launch.txt"), config.join("\n") + "\n").map_err(err)?;
    let mut launcher = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(dir.join(launcher_name))
        .map_err(err)?;
    let mut template =
        fs::File::open(bundle(app, "game-easyrpg")?.join("Launcher.exe")).map_err(err)?;
    std::io::copy(&mut template, &mut launcher).map_err(err)?;
    Ok(())
}

impl Project {
    #[cfg(windows)]
    fn export_entry(&self, stage: &Path) -> Result<ExportEntry, String> {
        let selected = self.exe.to_str().ok_or("invalidGamePath")?;
        let explicit_web = selected.to_ascii_lowercase().ends_with(".html");
        if explicit_web {
            return Ok(ExportEntry::Web(self.exe.clone()));
        }
        let old_launcher = selected.eq_ignore_ascii_case(EXPORT_LAUNCHER)
            && self.files.contains_key("Nola Game/launch.txt");
        let native = if !old_launcher && executable(&self.root.join(&self.exe)) {
            Some(self.exe.clone())
        } else {
            inferred_executable(&self.files)
        };
        if let Some(native) = native {
            let mut args = Vec::new();
            let mut cultures = self.files.keys().filter_map(|path| {
                if !path.to_ascii_lowercase().ends_with(".locres") || !stage.join(path).is_file() {
                    return None;
                }
                let parent = path.rsplit_once('/')?.0;
                let (domain, culture) = parent.rsplit_once('/')?;
                (domain.to_ascii_lowercase().contains("/localization/") && language_code(culture))
                    .then_some(culture)
            });
            if let Some(culture) = cultures.next() {
                if cultures.all(|other| other.eq_ignore_ascii_case(culture)) {
                    args.push(format!("-culture={culture}"));
                }
            }
            return Ok(ExportEntry::Native(native, args));
        }
        let pages = web_entries(&self.files, &self.exe);
        let stories: Vec<_> = pages
            .iter()
            .filter(|page| {
                let base = page.strip_suffix("index.html").unwrap_or_default();
                self.files
                    .contains_key(&format!("{base}scenes/startup.txt"))
            })
            .collect();
        if let [page] = stories.as_slice() {
            return Ok(ExportEntry::Web(PathBuf::from(page.as_str())));
        }
        if let [page] = pages.as_slice() {
            return Ok(ExportEntry::Web(PathBuf::from(page)));
        }
        if selected.to_ascii_lowercase().ends_with(".rpy")
            || selected.to_ascii_lowercase().ends_with(".rpyc")
        {
            let sdk = self.root.parent().and_then(|directory| {
                let player = directory.join("renpy.exe");
                (directory.join("renpy.py").is_file() && executable(&player)).then_some(player)
            });
            if let Some(player) = self.player.clone().or(sdk) {
                return Ok(ExportEntry::RenPy(self.exe.clone(), player));
            }
        }
        Err("gameExportLaunchEntry".into())
    }

    fn original(&self, rel: &str) -> Result<PathBuf, String> {
        let size = self.files.get(rel).ok_or("invalidGamePath")?;
        let path = self.root.join(rel);
        let meta = path.symlink_metadata().map_err(err)?;
        if linked(&meta)
            || !meta.is_file()
            || meta.len() != *size
            || !path
                .canonicalize()
                .map_err(err)?
                .starts_with(self.root.canonicalize().map_err(err)?)
        {
            return Err("gameChanged".into());
        }
        Ok(path)
    }
    fn finish(
        &mut self,
        app: &AppHandle,
        chinese: bool,
        family: &str,
        size: u64,
        language: &str,
        encoding: &str,
    ) -> Reply {
        let font = (!family.is_empty())
            .then(|| system_font(family))
            .transpose()?;
        let stage = self.stage.take().ok_or("noGameOutput")?;
        if fs::read_dir(stage.path()).map_err(err)?.next().is_none() {
            return Err("noGameOutput".into());
        }
        let runtime = self
            .runtime
            .filter(|name| stage.path().join(format!("nola-{name}.json")).is_file());
        if let Some(name) = runtime {
            let catalog = stage.path().join(format!("nola-{name}.json"));
            fs::write(stage.path().join(format!("nola-{name}.lang")), language).map_err(err)?;
            serde_json::from_reader::<_, Vec<(String, String)>>(
                fs::File::open(catalog).map_err(err)?,
            )
            .map_err(|_| "invalidGameResource")?;
        }
        let easyrpg = easyrpg_projects(stage.path(), &self.files, language);
        let renpy_catalog = stage.path().join("game/nola-translations.json");
        if renpy_catalog.is_file() {
            let translations: HashMap<String, String> =
                serde_json::from_reader(fs::File::open(&renpy_catalog).map_err(err)?)
                    .map_err(err)?;
            if translations.is_empty()
                || self.files.keys().any(|path| {
                    matches!(
                        path.to_ascii_lowercase().as_str(),
                        "game/nola-translations.rpy"
                            | "game/nola-translations.rpyc"
                            | "game/nola-translations.json"
                    )
                })
            {
                return Err("invalidGameResource".into());
            }
            let mut adapter = fs::File::create_new(stage.path().join("game/nola-translations.rpy"))
                .map_err(err)?;
            adapter
                .write_all(include_bytes!("renpy.rpy"))
                .map_err(err)?;
        }
        let recompile: std::collections::HashSet<_> = self
            .files
            .keys()
            .filter(|path| {
                path.strip_suffix(".rpyc")
                    .is_some_and(|script| stage.path().join(format!("{script}.rpy")).is_file())
            })
            .collect();
        #[cfg(windows)]
        let entry = if runtime == Some("rgss") {
            Some(install_rgss(
                app,
                stage.path(),
                rgss_name(&self.files).ok_or("invalidGameResource")?,
                family,
                font.as_ref(),
                chinese,
                size,
            )?)
        } else {
            easyrpg
                .is_empty()
                .then(|| self.export_entry(stage.path()))
                .transpose()?
        };
        let mut wolf_roots = Vec::new();
        if language.starts_with("zh") {
            for rel in self.files.keys() {
                let Some(root) = rel
                    .to_ascii_lowercase()
                    .strip_suffix("basicdata/game.dat")
                    .map(str::len)
                else {
                    continue;
                };
                if root != 0 && rel.as_bytes()[root - 1] != b'/' {
                    continue;
                }
                let path = stage.path().join(rel);
                if path.is_file()
                    && wolf_code_page(&path)? == Some(4)
                    && wolf_code_page(&self.original(rel)?)? == Some(1)
                {
                    wolf_roots.push(&rel[..root]);
                }
            }
        }
        let mut containers = Vec::new();
        for (rel, size) in &self.files {
            let from = self.original(rel)?;
            if let Some(hash) = self.hashes.get(rel) {
                if digest(&from)? != *hash {
                    return Err("gameChanged".into());
                }
            }
            #[cfg(windows)]
            if !easyrpg.is_empty() {
                let path = Path::new(rel);
                // EasyRPG reads the original RPG_RT metadata when available.
                let wrapper = path
                    .file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(|name| {
                        !name.eq_ignore_ascii_case("RPG_RT.exe")
                            && ((path == self.exe
                                && path
                                    .extension()
                                    .is_some_and(|ext| ext.eq_ignore_ascii_case("exe")))
                                || ["StartWindowed.exe", "StartFullscreen.exe"]
                                    .iter()
                                    .any(|launcher| name.eq_ignore_ascii_case(launcher)))
                    });
                let old_runtime = self.files.contains_key("Nola EasyRPG/launch.txt")
                    && (rel.starts_with("Nola EasyRPG/") || rel == EXPORT_LAUNCHER);
                if wrapper || old_runtime {
                    continue;
                }
            }
            #[cfg(windows)]
            if self.files.contains_key("Nola Game/launch.txt")
                && (rel.starts_with("Nola Game/") || rel == EXPORT_LAUNCHER)
            {
                continue;
            }
            if runtime == Some("rgss")
                && self.files.contains_key("Nola RGSS/rgss.rb")
                && (rel.starts_with("Nola RGSS/")
                    || matches!(rel.as_str(), "Fonts/Nola-RGSS.ttf" | "Fonts/Nola-RGSS.otf"))
            {
                continue;
            }
            if recompile.contains(rel) {
                continue;
            }
            let to = stage.path().join(rel);
            if to.exists() {
                if !rel.to_ascii_lowercase().ends_with(".utoc") {
                    continue;
                }
                // The uploaded data holds edits. Apply them only after all companion files exist.
                containers.push((to.clone(), fs::read(&to).map_err(err)?));
            }
            fs::create_dir_all(to.parent().ok_or("invalidGamePath")?).map_err(err)?;
            if fs::copy(from, to).map_err(err)? != *size {
                return Err("gameChanged".into());
            }
        }
        for root in wolf_roots {
            wolf_reference_encoding(stage.path(), &self.files, root)?;
        }
        for (toc, edits) in containers {
            super::iostore::apply(&toc, &edits)?;
        }
        if runtime == Some("unity") {
            super::unity::install_offline(app, stage.path())?;
        }
        if let Some(font) = &font {
            apply_resource_fonts(stage.path(), &self.files, font, language)?;
        }
        if chinese || font.is_some() || size != 100 {
            apply_fonts(
                stage.path(),
                &self.files,
                &self.exe,
                chinese,
                font.as_ref(),
                size,
            )?;
        }
        for project in &easyrpg {
            easyrpg_metadata(&stage.path().join(project), language)?;
        }
        #[cfg(windows)]
        if let [project] = easyrpg.as_slice() {
            easyrpg_launcher(
                app,
                stage.path(),
                &self.launcher,
                project,
                language,
                encoding,
            )?;
        } else {
            for project in &easyrpg {
                easyrpg_launcher(
                    app,
                    &stage.path().join(project),
                    &self.launcher,
                    Path::new("."),
                    language,
                    encoding,
                )?;
            }
        }
        #[cfg(windows)]
        if let Some(entry) = entry {
            let dir = stage.path();
            match entry {
                ExportEntry::Native(entry, arguments) => {
                    let mut config = vec!["native", entry.to_str().ok_or("invalidGamePath")?];
                    config.extend(arguments.iter().map(String::as_str));
                    write_export_launcher(app, dir, &self.launcher, &config)?;
                }
                ExportEntry::Web(entry) => {
                    let host = std::env::current_exe().map_err(err)?;
                    write_export_launcher(
                        app,
                        dir,
                        &self.launcher,
                        &[
                            "web",
                            entry.to_str().ok_or("invalidGamePath")?,
                            host.to_str().ok_or("invalidExecutable")?,
                        ],
                    )?;
                }
                ExportEntry::RenPy(entry, player) => {
                    write_export_launcher(
                        app,
                        dir,
                        &self.launcher,
                        &[
                            "renpy",
                            entry.to_str().ok_or("invalidGamePath")?,
                            player.to_str().ok_or("invalidExecutable")?,
                        ],
                    )?;
                }
            }
        }
        #[cfg(not(windows))]
        let _ = (app, encoding);
        let mut exported = EXPORTED.lock().map_err(err)?;
        let folder = stage.keep();
        self.copy = Some(folder.clone());
        let token = Uuid::new_v4().to_string();
        exported.insert(token.clone(), folder);
        Ok(json!(token))
    }
}

pub(super) fn needs_unity_libraries(arg: &Value) -> Result<bool, String> {
    let session = SESSION.lock().map_err(err)?;
    let project = session.as_ref().filter(|p| arg["id"] == p.id).ok_or("invalidGameSession")?;
    Ok(project.runtime == Some("unity") && super::unity::needs_offline_libraries(&project.root))
}

pub(super) fn handle(app: &AppHandle, ch: &str, arg: &Value) -> Reply {
    if ch == "game:offline-startup" {
        return startup(app);
    }
    if ch == "game:offline-choose-output" {
        return match app.dialog().file().blocking_pick_folder() {
            Some(folder) => Ok(json!(folder.into_path().map_err(err)?)),
            None => Ok(Value::Null),
        };
    }
    if ch == "game:offline-choose" {
        return select(app, arg["folder"] == true);
    }
    #[cfg(windows)]
    if ch == "game:offline-open-drop" {
        return drop::open(app, arg);
    }
    if ch == "game:offline-open-output" {
        let path = EXPORTED
            .lock()
            .map_err(err)?
            .get(arg["token"].as_str().ok_or("noGameOutput")?)
            .cloned()
            .ok_or("noGameOutput")?;
        let meta = path.symlink_metadata().map_err(err)?;
        if !meta.is_dir() || linked(&meta) {
            return Err("noGameOutput".into());
        }
        app.opener()
            .open_path(path.to_string_lossy().into_owned(), None::<String>)
            .map_err(err)?;
        return Ok(Value::Null);
    }
    let mut lock = SESSION.lock().map_err(err)?;
    if ch == "game:offline-close" {
        if lock.as_ref().is_some_and(|p| arg["id"] == p.id) {
            *lock = None;
        }
        return Ok(Value::Null);
    }
    let p = lock
        .as_mut()
        .filter(|p| arg["id"] == p.id)
        .ok_or("invalidGameSession")?;
    let rel = arg["path"].as_str().unwrap_or_default();
    match ch {
        "game:offline-write-targets"
        | "game:offline-read-targets"
        | "game:offline-find-targets" => {
            let language = arg["language"]
                .as_str()
                .filter(|code| language_code(code))
                .ok_or("invalidLanguage")?;
            match ch {
                "game:offline-write-targets" => {
                    let batch: Vec<(usize, String)> =
                        serde_json::from_value(arg["targets"].clone()).map_err(err)?;
                    let targets = p.targets.entry(language.into()).or_default();
                    for (index, text) in batch {
                        if text.trim().is_empty() {
                            targets.remove(&index);
                        } else {
                            targets.insert(index, text);
                        }
                    }
                    Ok(json!(targets.len()))
                }
                "game:offline-read-targets" => {
                    let indices: Vec<usize> =
                        serde_json::from_value(arg["indices"].clone()).map_err(err)?;
                    let result: Vec<_> = p
                        .targets
                        .get(language)
                        .into_iter()
                        .flat_map(|targets| {
                            indices
                                .iter()
                                .filter_map(|&index| targets.get(&index).map(|text| (index, text)))
                        })
                        .collect();
                    Ok(json!(result))
                }
                _ => {
                    let query = arg["query"].as_str().unwrap_or_default();
                    let matches: Vec<_> = p
                        .targets
                        .get(language)
                        .into_iter()
                        .flat_map(|targets| targets.iter())
                        .filter_map(|(&index, text)| {
                            (query.is_empty() || text.to_lowercase().contains(query))
                                .then_some(index)
                        })
                        .collect();
                    Ok(json!(matches))
                }
            }
        }
        "game:offline-font" | "game:offline-read" => {
            let offset = arg["offset"].as_u64().ok_or("invalidGameResource")?;
            let font = ch == "game:offline-font";
            if font != rel.is_empty() {
                return Err("invalidGameResource".into());
            }
            if offset == 0 {
                let (input, size): (Box<dyn Read + Send>, u64) = if font {
                    if let Some(family) = arg["family"].as_str().filter(|name| !name.is_empty()) {
                        let bytes = system_font(family)?.bytes;
                        let size = bytes.len() as u64;
                        (Box::new(std::io::Cursor::new(bytes)), size)
                    } else {
                        let Some(path) = chinese_font() else {
                            return Ok(Value::Null);
                        };
                        let file = fs::File::open(path).map_err(err)?;
                        let size = file.metadata().map_err(err)?.len();
                        (Box::new(file), size)
                    }
                } else if rel.to_ascii_lowercase().ends_with(".utoc") {
                    let path = p.original(rel)?;
                    let bytes = super::iostore::read(&path)?;
                    let size = bytes.len() as u64;
                    (Box::new(std::io::Cursor::new(bytes)), size)
                } else {
                    if !resource(rel) {
                        return Err("invalidGameResource".into());
                    }
                    let mut file = fs::File::open(p.original(rel)?).map_err(err)?;
                    let size = if rel.to_ascii_lowercase().ends_with(".rbpack") {
                        let prefix = bakin_prefix(&mut file)?;
                        file.rewind().map_err(err)?;
                        prefix
                    } else {
                        p.files[rel]
                    };
                    (Box::new(file), size)
                };
                p.download = Some(ResourceRead {
                    path: rel.to_owned(),
                    input,
                    position: 0,
                    size,
                    hash: Sha256::new(),
                });
            }
            let read = p.download.as_mut().ok_or("invalidGameResource")?;
            if read.path != rel || offset != read.position {
                return Err("invalidGameResource".into());
            }
            let total = read.size;
            let mut data = vec![0; (total - offset).min(READ_CHUNK) as usize];
            read.input.read_exact(&mut data).map_err(err)?;
            read.position += data.len() as u64;
            if !font {
                read.hash.update(&data);
            }
            if read.position == total {
                let mut read = p.download.take().ok_or("invalidGameResource")?;
                if !font {
                    // Bakin keeps bulk media on disk, but verify it along with the project.
                    std::io::copy(&mut read.input, &mut read.hash).map_err(err)?;
                    let digest = if rel.to_ascii_lowercase().ends_with(".utoc") {
                        digest(&p.original(rel)?)?
                    } else {
                        format!("{:x}", read.hash.finalize())
                    };
                    if p.hashes
                        .get(rel)
                        .is_some_and(|original| *original != digest)
                    {
                        return Err("gameChanged".into());
                    }
                    p.hashes.insert(rel.into(), digest);
                }
            }
            Ok(json!({ "size": total, "data": STANDARD.encode(data) }))
        }
        "game:offline-begin" => {
            p.upload = None;
            let parent = match arg["directory"].as_str().filter(|s| !s.is_empty()) {
                Some(path) => Path::new(path),
                None => p.root.parent().ok_or("invalidGamePath")?,
            };
            if !parent.is_absolute()
                || !parent.is_dir()
                || parent
                    .canonicalize()
                    .map_err(err)?
                    .starts_with(p.root.canonicalize().map_err(err)?)
            {
                return Err("invalidGameDirectory".into());
            }
            #[cfg(windows)]
            {
                let name = arg["launcher"].as_str().unwrap_or(EXPORT_LAUNCHER);
                let stem = name.strip_suffix(".exe").ok_or("invalidGameLauncher")?;
                let base = stem
                    .split('.')
                    .next()
                    .unwrap_or_default()
                    .trim()
                    .to_ascii_uppercase();
                if base.is_empty()
                    || stem.ends_with([' ', '.'])
                    || name.encode_utf16().count() > 255
                    || name.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
                    || name.chars().any(char::is_control)
                    || matches!(
                        base.as_str(),
                        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
                    )
                    || (base.starts_with("COM") || base.starts_with("LPT"))
                        && base.len() == 4
                        && base.as_bytes()[3].is_ascii_digit()
                    || p.files.keys().any(|path| path.eq_ignore_ascii_case(name))
                    || p.root.join(name).is_dir()
                {
                    return Err("invalidGameLauncher".into());
                }
                p.launcher = name.to_owned();
                p.copy = None;
            }
            if fs2::available_space(parent).map_err(err)? < p.files.values().sum::<u64>() {
                return Err("insufficientSpace".into());
            }
            let prefix = format!(
                "{} - Nola-",
                p.root.file_name().unwrap_or_default().to_string_lossy()
            );
            p.stage = Some(
                tempfile::Builder::new()
                    .prefix(&prefix)
                    .tempdir_in(parent)
                    .map_err(err)?,
            );
            Ok(Value::Null)
        }
        "game:offline-write" => {
            let stage = p.stage.as_ref().ok_or("noGameOutput")?;
            if rel.contains(['\\', ':', '\0'])
                || rel
                    .split('/')
                    .any(|s| s.is_empty() || s.ends_with(['.', ' ']))
                || rel.to_ascii_lowercase().ends_with(".rpyc")
                || !(resource(rel) && p.hashes.contains_key(rel)
                    || overlay(rel, &p.hashes)
                    || matches!(
                        (p.runtime, rel),
                        (Some("unity"), "nola-unity.json") | (Some("rgss"), "nola-rgss.json")
                    ))
            {
                return Err("invalidGamePath".into());
            }
            let data = arg["data"]
                .as_str()
                .filter(|s| !s.is_empty())
                .ok_or("invalidGameResource")?;
            let offset = arg["offset"].as_u64().ok_or("invalidGameResource")?;
            if offset == 0 && p.upload.is_none() {
                let to = stage.path().join(rel);
                let parent = to.parent().ok_or("invalidGamePath")?;
                fs::create_dir_all(parent).map_err(err)?;
                if !parent
                    .canonicalize()
                    .map_err(err)?
                    .starts_with(stage.path().canonicalize().map_err(err)?)
                {
                    return Err("invalidGamePath".into());
                }
                let file = fs::OpenOptions::new()
                    .create_new(true)
                    .read(true)
                    .write(true)
                    .open(to)
                    .map_err(err)?;
                p.upload = Some((rel.to_owned(), file, 0));
            }
            let (path, output, written) = p.upload.as_mut().ok_or("invalidGameResource")?;
            if path != rel || *written != offset {
                return Err("invalidGameResource".into());
            }
            let bytes = STANDARD.decode(data).map_err(err)?;
            output.write_all(&bytes).map_err(err)?;
            *written += bytes.len() as u64;
            if arg["final"] != true {
                return Ok(Value::Null);
            }
            let (_, mut output, written) = p.upload.take().ok_or("invalidGameResource")?;
            if rel.to_ascii_lowercase().ends_with(".rbpack") {
                let mut source = fs::File::open(p.original(rel)?).map_err(err)?;
                let offset = bakin_prefix(&mut source)?;
                output.rewind().map_err(err)?;
                if bakin_prefix(&mut output)? != written || written % 16 != offset % 16 {
                    return Err("invalidGameResource".into());
                }
                output.seek(SeekFrom::End(0)).map_err(err)?;
                source.seek(SeekFrom::Start(offset)).map_err(err)?;
                std::io::copy(&mut source, &mut output).map_err(err)?;
            }
            Ok(Value::Null)
        }
        "game:offline-abort" => {
            p.upload = None;
            p.stage = None;
            Ok(Value::Null)
        }
        "game:offline-finish" if p.upload.is_none() => {
            let size = arg["fontSize"]
                .as_u64()
                .filter(|size| (80..=120).contains(size))
                .ok_or("invalidGameFont")?;
            let language = arg["language"]
                .as_str()
                .filter(|code| language_code(code))
                .ok_or("invalidLanguage")?;
            p.finish(
                app,
                arg["chinese"] == true,
                arg["fontFamily"].as_str().unwrap_or(""),
                size,
                language,
                arg["encoding"].as_str().unwrap_or("auto"),
            )
        }
        "game:offline-launch" => {
            let dir = p.copy.as_ref().ok_or("noGameOutput")?;
            #[cfg(windows)]
            if p.player.is_none() && dir.join(&p.launcher).is_file() {
                let mut child = std::process::Command::new(dir.join(&p.launcher))
                    .current_dir(dir)
                    .spawn()
                    .map_err(err)?;
                if p.play {
                    crate::quit(app);
                }
                std::thread::spawn(move || {
                    let _ = child.wait();
                });
                return Ok(Value::Null);
            }
            if p.exe
                .extension()
                .is_some_and(|n| n.eq_ignore_ascii_case("html"))
            {
                return super::offline_web::launch(app, dir, &p.exe);
            }
            let mut command = if p
                .exe
                .extension()
                .is_some_and(|n| n.eq_ignore_ascii_case("rpy") || n.eq_ignore_ascii_case("rpyc"))
            {
                let player = if let Some(player) = &p.player {
                    player.clone()
                } else {
                    let Some(player) = app.dialog().file().set_title("Ren'Py").blocking_pick_file()
                    else {
                        return Ok(Value::Null);
                    };
                    player.into_path().map_err(err)?
                };
                if !executable(&player) {
                    return Err("invalidExecutable".into());
                }
                let mut cmd = std::process::Command::new(player);
                cmd.arg(dir).arg("run");
                cmd
            } else if let Some(lang) = arg["language"].as_str() {
                if !language_code(lang) {
                    return Err("invalidLanguage".into());
                }
                let player = if let Some(player) = &p.player {
                    player.clone()
                } else {
                    let Some(player) = app
                        .dialog()
                        .file()
                        .set_title("EasyRPG Player")
                        .blocking_pick_file()
                    else {
                        return Ok(Value::Null);
                    };
                    player.into_path().map_err(err)?
                };
                if !executable(&player) {
                    return Err("invalidExecutable".into());
                }
                let db = p.files.keys().find(|rel| {
                    rel.rsplit('/')
                        .next()
                        .is_some_and(|s| s.eq_ignore_ascii_case("RPG_RT.ldb"))
                });
                let root = db
                    .and_then(|s| s.rsplit_once('/'))
                    .map(|(d, _)| dir.join(d))
                    .unwrap_or_else(|| dir.clone());
                let mut cmd = std::process::Command::new(player);
                cmd.arg("--project-path")
                    .arg(root)
                    .arg("--language")
                    .arg(lang);
                cmd
            } else {
                let exe = dir.join(&p.exe);
                if !executable(&exe)
                    || digest(&exe)? != p.hashes[p.exe.to_str().ok_or("invalidExecutable")?]
                {
                    return Err("gameChanged".into());
                }
                std::process::Command::new(exe)
            };
            let cwd = if p
                .exe
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("exe"))
            {
                dir.join(p.exe.parent().ok_or("invalidExecutable")?)
            } else {
                dir.clone()
            };
            let mut child = command.current_dir(cwd).spawn().map_err(err)?;
            if p.play {
                println!("Nola launched game {} from {}", child.id(), dir.display());
                crate::quit(app);
            }
            std::thread::spawn(move || {
                let _ = child.wait();
            });
            Ok(Value::Null)
        }
        _ => Err("invalidGameCommand".into()),
    }
}
