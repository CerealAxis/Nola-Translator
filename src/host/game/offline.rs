//! Game paths come from the native picker or the local process command line.
use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use std::{
    collections::{HashMap, VecDeque},
    io::{Read, Seek, SeekFrom, Write},
};
use tauri_plugin_opener::OpenerExt;
use tempfile::TempDir;

const LIMIT: u64 = 96 * 1024 * 1024;
#[cfg(windows)]
const EXPORT_LAUNCHER: &str = "Play translated game.exe";
static SESSION: Mutex<Option<Project>> = Mutex::new(None);
static EXPORTED: Mutex<VecDeque<(String, PathBuf)>> = Mutex::new(VecDeque::new());

struct Project {
    id: String,
    root: PathBuf,
    exe: PathBuf,
    hashes: HashMap<String, String>,
    files: HashMap<String, u64>,
    stage: Option<TempDir>,
    copy: Option<PathBuf>,
    player: Option<PathBuf>,
    play: bool,
    upload: Option<(String, Vec<u8>)>,
    targets: HashMap<String, HashMap<usize, String>>,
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
                | "ks"
                | "json"
                | "po"
                | "csv"
                | "tsv"
                | "tscn"
                | "scn"
                | "rxdata"
                | "rvdata"
                | "rvdata2"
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
        || name.ends_with(".json.js")
        || name.ends_with("constants-stringtable.js")
        || name.ends_with("commonevent.dat")
        || name.ends_with("basicdata/game.dat")
        || (ext == "txt" && name.split('/').any(|p| p == "scenes"))
}

fn bakin_prefix(file: &mut fs::File) -> Result<u64, String> {
    let mut header = [0u8; 16];
    file.read_exact(&mut header).map_err(err)?;
    let n = u64::from_le_bytes(header[8..].try_into().map_err(err)?);
    if !header.starts_with(b"BKNPAK\0\x01") || !(32..=LIMIT - 16).contains(&n) {
        return Err("invalidGameResource".into());
    }
    Ok(n + 16)
}

fn scan(root: &Path, choice_story: Option<&Path>) -> Result<HashMap<String, u64>, String> {
    let mut pending = vec![root.to_owned()];
    let mut files = HashMap::new();
    let mut remaining = 250_000usize;
    while let Some(dir) = pending.pop() {
        for entry in fs::read_dir(&dir).map_err(err)? {
            remaining = remaining.checked_sub(1).ok_or("gameTooLarge")?;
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
    if folder {
        let Some(selection) = app.dialog().file().blocking_pick_folder() else {
            return Ok(Value::Null);
        };
        let path = selection.into_path().map_err(err)?;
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
        return prepare(app, path, None, false);
    }
    let picker = app.dialog().file();
    #[cfg(windows)]
    let picker = picker.add_filter("Game", &["exe", "html", "rpy", "ldb"]);
    let Some(selection) = picker.blocking_pick_file() else {
        return Ok(Value::Null);
    };
    prepare(app, selection.into_path().map_err(err)?, None, false)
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
    let renpy = name.ends_with(".rpy")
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
                        "wolf" | "rpyc" | "ucas" | "utoc" | "sig" | "rgssad" | "rgss2a" | "rgss3a"
                    )
                })
        })
        .map(|(path, size)| json!({ "path":path, "size":size }))
        .collect::<Vec<_>>();
    let pages = web_entries(&files, &exe);
    let has_gui = files.contains_key("game/gui.rpy");
    let answer = json!({
        "id":id,"name":root.file_name().and_then(|s|s.to_str()),"files":resources,
        "customFont":has_gui || !pages.is_empty() || files.keys().any(|name| {
            name.rsplit('/').next().is_some_and(|name| name.eq_ignore_ascii_case("rpg_rt.ldb"))
                || is_unreal_font(name)
        }),
        "fontSize":has_gui || pages.iter().any(|page| adjustable_web_text(page, &files))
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
        stage: None,
        copy: None,
        player,
        play,
        upload: None,
        targets: HashMap::new(),
    });
    Ok(answer)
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
    for (name, size) in files {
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
            || *size > 24 * 1024 * 1024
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
        if fallback.metadata().map_err(err)?.len() < 24 * 1024 * 1024 {
            let font = fs::read(&fallback).map_err(err)?;
            ttf_parser::Face::parse(&font, 0)
                .is_ok_and(|f| f.glyph_index('中').is_some())
                .then_some(font)
        } else {
            None
        }
    } else {
        None
    };
    if let Some(font) = custom
        .map(|font| font.bytes.as_slice())
        .or(fallback_font.as_deref())
    {
        for (rel, size) in files {
            if *size > 16 * 1024 * 1024 || !is_unreal_font(rel) {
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
        if !html.is_file() || html.metadata().map_err(err)?.len() > 4_194_304 {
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
    if !gui.is_file() || gui.metadata().map_err(err)?.len() > 2_097_152 {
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
    const MAX_FONT_BYTES: usize = 32 * 1024 * 1024;
    let face = ttf_parser::Face::parse(data, index).ok()?;
    let raw = face.raw_face();
    let otf = [*b"CFF ", *b"CFF2"]
        .iter()
        .any(|tag| raw.table(ttf_parser::Tag::from_bytes(tag)).is_some());
    let extension = if otf { "otf" } else { "ttf" }.to_owned();
    if ttf_parser::fonts_in_collection(data).is_none() {
        return (data.len() <= MAX_FONT_BYTES).then(|| CustomFont {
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
        let end = unpadded.next_multiple_of(4);
        if end > MAX_FONT_BYTES {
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
        .open(directory.join(EXPORT_LAUNCHER))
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
fn write_export_launcher(app: &AppHandle, dir: &Path, config: &[&str]) -> Result<(), String> {
    if config.iter().any(|line| line.contains(['\r', '\n'])) {
        return Err("invalidGamePath".into());
    }
    let runtime = dir.join("Nola Game");
    fs::create_dir(&runtime).map_err(err)?;
    fs::write(runtime.join("launch.txt"), config.join("\n") + "\n").map_err(err)?;
    let mut launcher = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(dir.join(EXPORT_LAUNCHER))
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
        if selected.to_ascii_lowercase().ends_with(".rpy") {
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
        let easyrpg = easyrpg_projects(stage.path(), &self.files, language);
        let recompile: std::collections::HashSet<_> = self
            .files
            .keys()
            .filter(|path| {
                path.strip_suffix(".rpyc")
                    .is_some_and(|script| stage.path().join(format!("{script}.rpy")).is_file())
            })
            .collect();
        #[cfg(windows)]
        let entry = easyrpg
            .is_empty()
            .then(|| self.export_entry(stage.path()))
            .transpose()?;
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
            if recompile.contains(rel) {
                continue;
            }
            let to = stage.path().join(rel);
            if to.exists() {
                continue;
            }
            fs::create_dir_all(to.parent().ok_or("invalidGamePath")?).map_err(err)?;
            if fs::copy(from, to).map_err(err)? != *size {
                return Err("gameChanged".into());
            }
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
            easyrpg_launcher(app, stage.path(), project, language, encoding)?;
        } else {
            for project in &easyrpg {
                easyrpg_launcher(
                    app,
                    &stage.path().join(project),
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
                    write_export_launcher(app, dir, &config)?;
                }
                ExportEntry::Web(entry) => {
                    let host = std::env::current_exe().map_err(err)?;
                    write_export_launcher(
                        app,
                        dir,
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
        exported.push_back((token.clone(), folder));
        if exported.len() > 16 {
            exported.pop_front();
        }
        Ok(json!(token))
    }
}

pub(super) fn handle(app: &AppHandle, ch: &str, arg: &Value) -> Reply {
    if ch == "game:offline-startup" {
        return startup(app);
    }
    if ch == "game:offline-choose" {
        return select(app, arg["folder"] == true);
    }
    if ch == "game:offline-open-output" {
        let path = EXPORTED
            .lock()
            .map_err(err)?
            .iter()
            .find(|(token, _)| arg["token"] == token.as_str())
            .map(|(_, path)| path.clone())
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
                    if batch.len() > 256 || batch.iter().any(|(index, _)| *index >= 200_000) {
                        return Err("invalidGameResource".into());
                    }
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
                    if indices.len() > 512 {
                        return Err("invalidGameResource".into());
                    }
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
        "game:offline-font" => {
            if let Some(family) = arg["family"].as_str().filter(|family| !family.is_empty()) {
                let font = system_font(family)?;
                return Ok(Value::String(STANDARD.encode(font.bytes)));
            }
            let Some(path) = chinese_font() else {
                return Ok(Value::Null);
            };
            if path.metadata().map_err(err)?.len() > 32 * 1024 * 1024 {
                return Ok(Value::Null);
            }
            Ok(Value::String(STANDARD.encode(fs::read(path).map_err(err)?)))
        }
        "game:offline-read" => {
            let bakin = rel.to_ascii_lowercase().ends_with(".rbpack");
            if !resource(rel) || p.files.get(rel).is_none_or(|n| !bakin && *n > LIMIT) {
                return Err("invalidGameResource".into());
            }
            let input = p.original(rel)?;
            // Leave bulk media on disk, sending only the Bakin project over IPC.
            let data = if bakin {
                let mut file = fs::File::open(&input).map_err(err)?;
                let mut data = vec![0; bakin_prefix(&mut file)? as usize];
                file.rewind().map_err(err)?;
                file.read_exact(&mut data).map_err(err)?;
                data
            } else {
                fs::read(&input).map_err(err)?
            };
            p.hashes.insert(
                rel.into(),
                if bakin {
                    digest(&input)?
                } else {
                    format!("{:x}", Sha256::digest(&data))
                },
            );
            Ok(Value::String(STANDARD.encode(data)))
        }
        "game:offline-begin" => {
            p.upload = None;
            let parent = p.root.parent().ok_or("invalidGamePath")?;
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
                || !(resource(rel) && p.hashes.contains_key(rel) || overlay(rel, &p.hashes))
            {
                return Err("invalidGamePath".into());
            }
            let data = arg["data"]
                .as_str()
                .filter(|s| !s.is_empty() && s.len() <= 2 * 1024 * 1024)
                .ok_or("invalidGameResource")?;
            let (path, bytes) = p.upload.get_or_insert_with(|| (rel.to_owned(), Vec::new()));
            if path != rel
                || arg["offset"].as_u64() != Some(bytes.len() as u64 / 3 * 4)
                || bytes.len() >= 192 * 1024 * 1024
            {
                return Err("invalidGameResource".into());
            }
            STANDARD.decode_vec(data, bytes).map_err(err)?;
            if arg["final"] != true {
                return Ok(Value::Null);
            }
            let (_, bytes) = p.upload.take().ok_or("invalidGameResource")?;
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
            let mut output = fs::File::create_new(to).map_err(err)?;
            output.write_all(&bytes).map_err(err)?;
            if rel.to_ascii_lowercase().ends_with(".rbpack") {
                let mut source = fs::File::open(p.original(rel)?).map_err(err)?;
                let offset = bakin_prefix(&mut source)?;
                if bytes.len() < 16
                    || !bytes.starts_with(b"BKNPAK\0\x01")
                    || u64::from_le_bytes(bytes[8..16].try_into().map_err(err)?)
                        != bytes.len() as u64 - 16
                    || bytes.len() as u64 % 16 != offset % 16
                {
                    return Err("invalidGameResource".into());
                }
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
            if p.player.is_none() && dir.join(EXPORT_LAUNCHER).is_file() {
                let mut child = std::process::Command::new(dir.join(EXPORT_LAUNCHER))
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
                .is_some_and(|n| n.eq_ignore_ascii_case("rpy"))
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
