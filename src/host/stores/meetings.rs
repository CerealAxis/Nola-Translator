use super::{arg, atomic_write, message, read, regular, string, write, Reply, INVALID, LARGE};
use chrono::{Local, TimeZone};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Mutex,
};
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;

const MISSING: &str = "MEETING_NOT_FOUND";
static WRITER: Mutex<()> = Mutex::new(());
static SEARCH_GENERATION: AtomicU64 = AtomicU64::new(0);

pub(crate) fn begin_meeting_search() -> u64 {
    SEARCH_GENERATION.fetch_add(1, Ordering::Relaxed).wrapping_add(1)
}

fn search_current(generation: Option<u64>) -> bool {
    generation.is_none_or(|value| value == SEARCH_GENERATION.load(Ordering::Relaxed))
}

fn valid(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn directory(root: &Path, id: &str) -> Result<PathBuf, String> {
    if !valid(id) {
        return Err(INVALID.into());
    }
    let dir = root.join(id);
    if !fs::symlink_metadata(&dir).is_ok_and(|meta| meta.is_dir()) {
        return Err(MISSING.into());
    }
    Ok(dir)
}

fn audio(path: &Path, name: &str) -> Option<Option<u64>> {
    if !matches!(name, "audio.mp3" | "audio.wav") {
        return None;
    }
    let mut file = regular(&path.join(name)).ok()?;
    if name == "audio.mp3" {
        let mut bytes = vec![];
        file.take(65536).read_to_end(&mut bytes).ok()?;
        let frame = bytes.windows(4).any(|p| {
            p[0] == 255
                && p[1] & 224 == 224
                && p[1] & 24 != 8
                && p[1] & 6 != 0
                && p[2] >> 4 != 0
                && p[2] >> 4 != 15
                && p[2] & 12 != 12
        });
        return frame.then_some(None);
    }
    let mut header = [0u8; 44];
    file.read_exact(&mut header).ok()?;
    let u32_at =
        |n| u32::from_le_bytes([header[n], header[n + 1], header[n + 2], header[n + 3]]) as u64;
    let align = u16::from_le_bytes([header[32], header[33]]) as u64;
    let rate = u32_at(24);
    let length = u32_at(40);
    if &header[0..4] != b"RIFF"
        || &header[8..16] != b"WAVEfmt "
        || u32_at(16) != 16
        || header[20..22] != [1, 0]
        || header[34..36] != [16, 0]
        || &header[36..40] != b"data"
        || align == 0
        || align != u16::from_le_bytes([header[22], header[23]]) as u64 * 2
        || rate == 0
        || u32_at(28) != rate * align
        || length == 0
        || length % align != 0
        || file.metadata().ok()?.len() < 44 + length
    {
        return None;
    }
    let bytes_per_second = rate * align;
    Some(Some(
        (length * 1000 + bytes_per_second / 2) / bytes_per_second,
    ))
}

fn metadata(root: &Path, id: &str) -> Reply {
    let dir = directory(root, id)?;
    let mut meta = read(&dir.join("meeting.json"), LARGE)?;
    if meta["meetingId"] != id {
        return Err(MISSING.into());
    }
    if let Some(name) = meta["audioFile"].as_str() {
        match audio(&dir, name) {
            Some(Some(ms)) => meta["audioDurationMs"] = ms.into(),
            Some(None) => (),
            None => {
                let object = meta.as_object_mut().ok_or(INVALID)?;
                object.remove("audioFile");
                object.remove("audioDurationMs");
            }
        }
    }
    Ok(meta)
}

pub fn recording_path(data: &Path, id: &str) -> Result<PathBuf, String> {
    let root = data.join("meetings");
    if !fs::symlink_metadata(&root).is_ok_and(|m| m.is_dir()) {
        return Err(MISSING.into());
    }
    let meta = metadata(&root, id)?;
    if meta["state"] == "running" {
        return Err(INVALID.into());
    }
    let file = meta["audioFile"].as_str().ok_or(MISSING)?;
    Ok(directory(&root, id)?.join(file))
}

// Decode the validated recording separately so opening a transcript never waits for FFmpeg.
// Rectify before downsampling to keep speech amplitude instead of cancelling opposite phases.
pub async fn waveform(app: &AppHandle, data: &Path, arg: &Value) -> Reply {
    let id = string(arg)?;
    let root = data.join("meetings");
    let meta = metadata(&root, id)?;
    let name = meta["audioFile"].as_str().ok_or(MISSING)?;
    let file = regular(&directory(&root, id)?.join(name)).map_err(message)?;
    let format = if name == "audio.mp3" { "mp3" } else { "wav" };
    let mut cmd = tokio::process::Command::new(crate::media::ffmpeg(app)?);
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    cmd.kill_on_drop(true)
        .stdin(file)
        .args(["-v", "error", "-f", format, "-i", "pipe:0", "-vn", "-af"])
        .arg("aformat=channel_layouts=mono,aeval=abs(val(0)),aresample=20")
        .args(["-fs", "4194304", "-f", "s16le", "pipe:1"])
        .stderr(std::process::Stdio::null());
    let result = tokio::time::timeout(std::time::Duration::from_secs(60), cmd.output())
        .await
        .map_err(message)?
        .map_err(message)?;
    let samples = result.stdout.len() / 2;
    if !result.status.success() || samples == 0 {
        return Ok(json!([]));
    }
    let bins = samples.min(128);
    let mut peaks = vec![0u16; bins];
    for (index, pair) in result.stdout.chunks_exact(2).enumerate() {
        let peak = &mut peaks[index * bins / samples];
        *peak = (*peak).max(i16::from_le_bytes([pair[0], pair[1]]).unsigned_abs());
    }
    Ok(json!(peaks))
}

fn list(root: &Path, generation: Option<u64>) -> Result<Vec<Value>, String> {
    let mut rows = vec![];
    if !root.exists() {
        return Ok(rows);
    }
    for entry in fs::read_dir(root).map_err(message)? {
        if !search_current(generation) {
            return Ok(vec![]);
        }
        let entry = entry.map_err(message)?;
        if let Some(id) = entry.file_name().to_str() {
            if let Ok(meta) = metadata(root, id) {
                rows.push(meta);
            }
        }
    }
    rows.sort_by_key(|row| std::cmp::Reverse(row["startedAtMs"].as_i64().unwrap_or_default()));
    Ok(rows)
}

// 切换 meeting.json 的版本号前，旧字幕和编辑记录始终可读。
fn transcript_dir(dir: &Path, meta: &Value) -> Result<PathBuf, String> {
    match meta["transcriptRevision"].as_u64() {
        Some(n) if n > 0 => directory(dir, &format!("transcript-{}", n % 2)),
        _ => Ok(dir.to_owned()),
    }
}

#[derive(Deserialize)]
struct RecordedCue {
    start: f64,
    end: f64,
    source: String,
    target: String,
    speaker: Option<u32>,
}

fn replace_transcript(dir: &Path, meta: &mut Value, input: &Value) -> Result<(), String> {
    let previous = meta["transcriptRevision"].as_u64().unwrap_or(0);
    if meta["state"] == "running"
        || !meta["audioFile"].is_string()
        || input["revision"] != previous
        || input["editVersion"] != meta["editVersion"].as_u64().unwrap_or(0)
    {
        return Err("MEETING_CHANGED".into());
    }
    let target = string(&input["target"])?;
    let cues = input["cues"].as_array().ok_or(INVALID)?;
    if target.is_empty() || target.len() > 32 || !(1..=100000).contains(&cues.len()) {
        return Err(INVALID.into());
    }
    let revision = previous.checked_add(1).ok_or(INVALID)?;
    let translate = target != "none";
    let mut data = Vec::new();
    let mut first = i64::MAX;
    let mut last = 0;
    for (index, item) in cues.iter().enumerate() {
        let cue = RecordedCue::deserialize(item).map_err(message)?;
        let start = (cue.start * 1000.).round() as i64;
        let end = (cue.end * 1000.).round() as i64;
        if start < 0
            || end <= start
            || cue.source.trim().is_empty()
            || translate && cue.target.trim().is_empty()
            || cue.speaker == Some(0)
            || cue.source.encode_utf16().count() > 64000
            || cue.target.encode_utf16().count() > 64000
        {
            return Err(INVALID.into());
        }
        first = first.min(start);
        last = last.max(end);
        let mut row = json!({
            "segmentId":format!("r{revision}-{index}"), "revision":1, "isFinal":true,
            "captureTimed":true, "startedAtMs":start, "endedAtMs":end,
            "sourceLanguage":meta["sourceLanguage"], "sourceText":cue.source,
            "translations":[]
        });
        if translate {
            row["translations"] = json!([{"targetLanguage":target, "text":cue.target, "state":"complete", "provider":"caption"}]);
        }
        if let Some(speaker) = cue.speaker {
            row["speakerId"] = json!(format!("r{revision}-{speaker}"));
            row["speakerNumber"] = json!(speaker);
        }
        serde_json::to_writer(&mut data, &row).map_err(message)?;
        data.push(b'\n');
    }
    meta["transcriptRevision"] = revision.into();
    let folder = dir.join(format!("transcript-{}", revision % 2));
    if !folder.exists() {
        fs::create_dir(&folder).map_err(message)?;
    }
    let folder = transcript_dir(dir, meta)?;
    atomic_write(&folder.join("segments.jsonl"), &data)?;
    write(&folder.join("edits.json"), &json!([]), LARGE)?;
    meta["editVersion"] = 0.into();
    meta["targetLanguage"] = target.into();
    meta["audioClock"] = "capture".into();
    if meta["sourceKind"] == "recording" {
        meta["speakerIdentification"] = input["speaker"].as_bool().unwrap_or(true).into();
    }
    meta["contentStartedAtMs"] = first.into();
    meta["contentEndedAtMs"] = last.into();
    meta["durationMs"] = (last - first).into();
    meta["segmentCount"] = cues.len().into();
    let obj = meta.as_object_mut().ok_or(INVALID)?;
    obj.remove("untimed");
    obj.remove("minutes");
    Ok(())
}

pub fn save_imported_recording(data: &Path, input: &Value, file: &Path, duration: u64) -> Reply {
    let source = string(&input["source"])?;
    let title: String = string(&input["title"])?.trim().chars().take(120).collect();
    if source.is_empty() || source.len() > 32 || duration == 0 {
        return Err(INVALID.into());
    }
    let root = data.join("meetings");
    fs::create_dir_all(&root).map_err(message)?;
    if !fs::symlink_metadata(&root).is_ok_and(|meta| meta.is_dir()) {
        return Err(INVALID.into());
    }
    let now = Local::now();
    let id = format!("{}-{}", now.format("%Y%m%d-%H%M%S"), Uuid::new_v4());
    let temp = tempfile::tempdir_in(&root).map_err(message)?;
    let audio_file = "audio.mp3";
    fs::copy(file, temp.path().join(audio_file)).map_err(message)?;
    if audio(temp.path(), audio_file).is_none() {
        return Err("MEETING_AUDIO_UNAVAILABLE".into());
    }
    let mut meta = json!({
        "meetingId":id,"title":title,"titleIsCustom":!title.is_empty(),"daySequence":0,
        "sourceKind":"recording","state":"completed","sourceLanguage":source,
        "startedAtMs":now.timestamp_millis(),"endedAtMs":now.timestamp_millis(),
        "audioFile":audio_file,"audioDurationMs":duration
    });
    replace_transcript(
        temp.path(),
        &mut meta,
        &json!({
            "revision":0,"editVersion":0,"target":input["target"],"cues":input["cues"],"speaker":input["speaker"]
        }),
    )?;
    write(&temp.path().join("meeting.json"), &meta, LARGE)?;
    fs::rename(temp.path(), root.join(id)).map_err(message)?;
    Ok(meta)
}

fn history(dir: &Path) -> Result<Vec<Value>, String> {
    let edits = read(&dir.join("edits.json"), LARGE)?;
    match edits {
        Value::Null => Ok(vec![]),
        Value::Array(items) => {
            for item in &items {
                validate_edit(item)?;
            }
            Ok(items)
        }
        _ => Err(INVALID.into()),
    }
}

fn validate_edit(edit: &Value) -> Result<(), String> {
    if edit["kind"] == "undo" {
        return Ok(());
    }
    let ids = edit["ids"].as_array().ok_or(INVALID)?;
    if !(1..=100000).contains(&ids.len())
        || !ids.iter().all(|id| {
            id.as_str()
                .is_some_and(|x| (1..=512).contains(&x.encode_utf16().count()))
        })
    {
        return Err(INVALID.into());
    }
    let bounded = |key: &str, limit| {
        edit[key]
            .as_str()
            .is_some_and(|x| x.encode_utf16().count() <= limit)
    };
    let accepted = match string(&edit["kind"])? {
        "flag" => edit["value"].is_boolean(),
        "assign" => {
            ids.len() == 1
                && bounded("speaker", 512)
                && !string(&edit["speaker"])?.trim().is_empty()
                && edit["number"].as_u64().is_some_and(|n| n > 0)
                && (edit.get("name").is_none()
                    || (bounded("name", 100) && !string(&edit["name"])?.trim().is_empty()))
        }
        "speaker" => {
            bounded("name", 100)
                && !string(&edit["name"])?.trim().is_empty()
                && (edit.get("speaker").is_none() || bounded("speaker", 512))
                && (edit.get("number").is_none() || edit["number"].as_u64().is_some_and(|n| n > 0))
        }
        "correct" => {
            bounded("language", 32)
                && bounded("value", 64000)
                && (edit.get("find").is_none() || (bounded("find", 64000) && edit["find"] != ""))
                && (edit.get("source").is_none() || bounded("source", 64000))
                && (edit.get("inSource").is_none() || edit["inSource"].is_boolean())
        }
        _ => false,
    };
    if !accepted {
        return Err(INVALID.into());
    }
    Ok(())
}

fn apply_edit(row: &mut Value, edit: &Value) -> Result<(), String> {
    match string(&edit["kind"])? {
        "flag" => row["review"] = edit["value"].clone(),
        "speaker" | "assign" => {
            if let Some(name) = edit.get("name") {
                row["speakerName"] = name.clone();
            } else {
                row.as_object_mut().ok_or(INVALID)?.remove("speakerName");
            }
            if edit["speaker"].as_str().is_some_and(|s| !s.is_empty()) {
                row["speakerId"] = edit["speaker"].clone();
                if let Some(number) = edit.get("number") {
                    row["speakerNumber"] = number.clone();
                } else {
                    row.as_object_mut().ok_or(INVALID)?.remove("speakerNumber");
                }
            }
        }
        "correct" => {
            let source = edit["inSource"] == true;
            let language = string(&edit["language"])?;
            let replacement = string(&edit["value"])?;
            let text = if let Some(find) = edit["find"].as_str() {
                if row["corrected"] == true {
                    return Ok(());
                }
                let before = if source {
                    string(&row["sourceText"])?
                } else {
                    row["translations"]
                        .as_array()
                        .ok_or(INVALID)?
                        .iter()
                        .find(|t| t["targetLanguage"] == language)
                        .and_then(|t| t["text"].as_str())
                        .unwrap_or("")
                };
                if !before.contains(find) {
                    return Ok(());
                }
                before.replace(find, replacement)
            } else {
                row["corrected"] = true.into();
                replacement.to_owned()
            };
            if let Some(original) = edit.get("source") {
                row["sourceText"] = original.clone();
            }
            if source {
                row["sourceText"] = text.into();
            } else if !language.is_empty() {
                let targets = row["translations"].as_array_mut().ok_or(INVALID)?;
                targets.retain(|t| t["targetLanguage"] != language);
                targets.push(json!({"targetLanguage": language, "text": text, "state":"complete", "provider":"manual"}));
            }
            row["revision"] = row["revision"]
                .as_u64()
                .unwrap_or(0)
                .saturating_add(1)
                .into();
        }
        _ => (),
    }
    Ok(())
}

fn segments(dir: &Path, generation: Option<u64>) -> Result<Vec<Value>, String> {
    let path = dir.join("segments.jsonl");
    if !path.exists() {
        return Ok(vec![]);
    }
    let file = regular(&path).map_err(message)?;
    let mut rows: Vec<Value> = vec![];
    let mut index = HashMap::<String, usize>::new();
    for line in BufReader::new(file).split(b'\n') {
        if !search_current(generation) {
            return Ok(vec![]);
        }
        // Ignore an incomplete last append after a crash.
        let Ok(mut row) = serde_json::from_slice::<Value>(&line.map_err(message)?) else {
            continue;
        };
        let Some(id) = row["segmentId"].as_str().map(str::to_owned) else {
            continue;
        };
        if id.is_empty() || !row["sourceText"].is_string() || !row["startedAtMs"].is_number() {
            continue;
        }
        if !row["translations"].is_array() {
            row["translations"] = json!([]);
        }
        if !row["revision"].is_number() {
            row["revision"] = 0.into();
        }
        row["isFinal"] = (row["isFinal"] == true).into();
        let slot = *index.entry(id).or_insert(rows.len());
        if slot == rows.len() {
            rows.push(row);
        } else if row["revision"].as_f64() >= rows[slot]["revision"].as_f64() {
            rows[slot] = row;
        }
    }
    for edit in history(dir)? {
        if !search_current(generation) {
            return Ok(vec![]);
        }
        if let Some(ids) = edit["ids"].as_array() {
            for id in ids {
                if let Some(slot) = index.get(string(id)?) {
                    apply_edit(&mut rows[*slot], &edit)?;
                }
            }
        }
    }
    rows.sort_by(|a, b| {
        a["startedAtMs"]
            .as_f64()
            .partial_cmp(&b["startedAtMs"].as_f64())
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    Ok(rows)
}

pub(crate) fn search_meetings(data: &Path, args: &[Value], generation: u64) -> Reply {
    let generation = Some(generation);
    let root = &data.join("meetings");
    if fs::symlink_metadata(root).is_ok_and(|meta| !meta.is_dir()) {
        return Err(INVALID.into());
    }
    let query = string(arg(args, 0)?)?;
    if query.encode_utf16().count() > 4096 {
        return Err(INVALID.into());
    }
    let needle = query.trim().to_lowercase();
    if needle.is_empty() || !search_current(generation) {
        return Ok(json!([]));
    }
    let speaker = args
        .get(1)
        .and_then(Value::as_str)
        .unwrap_or("Speaker {number}");
    let unknown = args
        .get(2)
        .and_then(Value::as_str)
        .unwrap_or("Unknown speaker");
    let mut hits = vec![];
    for meta in list(root, generation)? {
        if !search_current(generation) {
            return Ok(json!([]));
        }
        let id = string(&meta["meetingId"])?;
        let hit = |text: &str, row: Option<&Value>, language: Option<&Value>| -> Option<Value> {
            let folded = text.to_lowercase();
            let pos = folded.find(&needle)?;
            let start = folded[..pos].chars().count();
            let offset = start.saturating_sub(30);
            let fragment: String = text
                .chars()
                .skip(offset)
                .take(start - offset + needle.chars().count() + 40)
                .collect();
            let mut entry = json!({"meetingId":id, "fragment":fragment});
            if let Some(row) = row {
                entry["id"] = row["segmentId"].clone();
            }
            if let Some(lang) = language {
                entry["language"] = lang.clone();
            }
            Some(entry)
        };
        if let Some(entry) = hit(meta["notes"].as_str().unwrap_or(""), None, None) {
            hits.push(entry);
            continue;
        }
        let rows = directory(root, id)
            .and_then(|path| transcript_dir(&path, &meta))
            .and_then(|path| segments(&path, generation));
        let Ok(rows) = rows else {
            continue;
        };
        for row in rows {
            if !search_current(generation) {
                return Ok(json!([]));
            }
            let label = match row["speakerName"].as_str().filter(|name| !name.is_empty()) {
                Some(name) => name.to_string(),
                None => row["speakerNumber"]
                    .as_u64()
                    .filter(|n| *n > 0)
                    .map(|n| speaker.replace("{number}", &n.to_string()))
                    .unwrap_or_else(|| unknown.to_string()),
            };
            let found = hit(string(&row["sourceText"])?, Some(&row), None)
                .or_else(|| hit(&label, Some(&row), None))
                .or_else(|| {
                    row["translations"]
                        .as_array()?
                        .iter()
                        .find_map(|t| hit(t["text"].as_str()?, Some(&row), t.get("targetLanguage")))
                });
            if let Some(entry) = found {
                hits.push(entry);
                break;
            }
        }
    }
    Ok(if search_current(generation) {
        Value::Array(hits)
    } else {
        json!([])
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Cue {
    start: f64,
    end: f64,
    source: String,
    target: String,
    direction: Option<String>,
    source_language: Option<String>,
    target_language: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Conversation {
    title: String,
    source_language: String,
    target_language: String,
    cues: Vec<Cue>,
}

fn conversation(root: &Path, input: &Value) -> Reply {
    let Conversation {
        title,
        source_language,
        target_language,
        cues,
    } = Conversation::deserialize(input).map_err(message)?;
    let imported = cues
        .iter()
        .all(|cue| cue.direction.is_none() && cue.start == 0.0 && cue.end == 0.0);
    if !(1..=100000).contains(&cues.len())
        || title.encode_utf16().count() > 240
        || source_language.encode_utf16().count() > 32
        || target_language.encode_utf16().count() > 32
    {
        return Err(INVALID.into());
    }
    let mut data = Vec::new();
    let mut first = i64::MAX;
    let mut last = 0;
    let mut conversation = false;
    for (i, cue) in cues.iter().enumerate() {
        if !matches!(cue.direction.as_deref(), Some("uplink" | "downlink") | None)
            || cue.source.encode_utf16().count() > 64000
            || cue.target.encode_utf16().count() > 64000
            || (!imported && (cue.start < 0.0 || cue.end <= cue.start))
            || cue.end > 9e12
            || [
                cue.source_language.as_deref(),
                cue.target_language.as_deref(),
            ]
            .into_iter()
            .flatten()
            .any(|code| !(1..=32).contains(&code.encode_utf16().count()))
        {
            return Err(INVALID.into());
        }
        let down = cue.direction.as_deref() == Some("downlink");
        let source = cue.source_language.as_ref().unwrap_or(if down {
            &target_language
        } else {
            &source_language
        });
        let target = cue.target_language.as_ref().unwrap_or(if down {
            &source_language
        } else {
            &target_language
        });
        let start = (cue.start * 1000.0).round() as i64;
        let end = (cue.end * 1000.0).round() as i64;
        first = first.min(start);
        last = last.max(end);
        let mut row = json!({"segmentId":i.to_string(), "revision":1, "isFinal":true,
      "startedAtMs":start,"endedAtMs":end,"sourceText":cue.source,"sourceLanguage":source,"translations":[]});
        if !cue.target.is_empty() {
            row["translations"] = json!([{"text":cue.target,"provider":"caption","state":"complete","targetLanguage":target}]);
        }
        if let Some(direction) = &cue.direction {
            conversation = true;
            row["direction"] = json!(direction);
        }
        serde_json::to_writer(&mut data, &row).map_err(message)?;
        data.push(b'\n');
    }
    let now = Local::now();
    let id = format!(
        "{}-{}",
        now.format("%Y%m%d-%H%M%S"),
        &Uuid::new_v4().to_string()[..8]
    );
    let count = list(root, None)?
        .iter()
        .filter(|meta| {
            meta["startedAtMs"]
                .as_i64()
                .and_then(|t| Local.timestamp_millis_opt(t).single())
                .is_some_and(|t| t.date_naive() == now.date_naive())
        })
        .count();
    let mut meta = json!({"meetingId":id,"title":title.trim().chars().take(120).collect::<String>(),"titleIsCustom": !title.trim().is_empty(),
    "startedAtMs":now.timestamp_millis(),"endedAtMs":now.timestamp_millis(),"daySequence":count,"segmentCount":cues.len(),
    "sourceLanguage":source_language,"targetLanguage":target_language,"state":"completed","contentStartedAtMs":first,
    "contentEndedAtMs":last,"durationMs":last-first,"sourceKind":if conversation {"conversation"} else {"browser"}});
    if last == 0 {
        meta["untimed"] = true.into();
    }
    let directory = root.join(id);
    fs::create_dir_all(root).map_err(message)?;
    fs::create_dir(&directory).map_err(message)?;
    atomic_write(&directory.join("segments.jsonl"), &data)?;
    write(&directory.join("meeting.json"), &meta, LARGE)?;
    Ok(meta)
}

pub(super) fn handle(app: &AppHandle, data: &Path, channel: &str, args: &[Value]) -> Reply {
    let root = data.join("meetings");
    if fs::symlink_metadata(&root).is_ok_and(|meta| !meta.is_dir()) {
        return Err(INVALID.into());
    }
    let guard = WRITER.lock().map_err(message)?;
    match channel {
        "meeting:list" => return Ok(Value::Array(list(&root, None)?)),
        "meeting:conversation" => return conversation(&root, arg(args, 0)?),
        _ => (),
    }
    let id = string(arg(args, 0)?)?;
    if !valid(id) {
        return Err(INVALID.into());
    }
    let mut meta = match metadata(&root, id) {
        Err(error)
            if error == MISSING && matches!(channel, "meeting:get" | "meeting:audio-url") =>
        {
            return Ok(Value::Null)
        }
        Err(error) if error == MISSING && channel == "meeting:delete" => return Ok(true.into()),
        result => result?,
    };
    let dir = directory(&root, id)?;
    match channel {
        "meeting:get" => return Ok(meta),
        "meeting:read" => return Ok(Value::Array(segments(&transcript_dir(&dir, &meta)?, None)?)),
        "meeting:replace-transcript" => {
            replace_transcript(&dir, &mut meta, arg(args, 1)?)?;
        }
        "meeting:audio-url" => {
            return Ok(match meta["audioFile"].as_str() {
                Some(name) => format!("nola-audio://local/{id}/{name}").into(),
                None => Value::Null,
            })
        }
        "meeting:rename" => {
            let title = string(arg(args, 1)?)?.trim();
            if title.is_empty() {
                return Err("MEETING_NAME_EMPTY".into());
            }
            meta["title"] = title.chars().take(120).collect::<String>().into();
            meta["titleIsCustom"] = true.into();
        }
        "meeting:set-minutes" => {
            if arg(args, 2)? != meta["transcriptRevision"].as_u64().unwrap_or(0) {
                return Err("MEETING_CHANGED".into());
            }
            let points = arg(args, 1)?.as_array().ok_or(INVALID)?;
            if points.is_empty()
                || points.len() > 2000
                || points.iter().any(|point| {
                    !matches!(
                        point["section"].as_str(),
                        Some("overview" | "decisions" | "tasks" | "questions")
                    ) || !point["text"]
                        .as_str()
                        .is_some_and(|s| !s.trim().is_empty() && s.chars().count() <= 2000)
                })
            {
                return Err(INVALID.into());
            }
            meta["minutes"] = Value::Array(points.clone());
        }
        "meeting:set-notes" => {
            let notes = string(arg(args, 1)?)?;
            if notes.trim().is_empty() {
                meta.as_object_mut().ok_or(INVALID)?.remove("notes");
            } else {
                meta["notes"] = notes.into();
            }
        }
        "meeting:edit" => {
            let edit = arg(args, 1)?;
            validate_edit(edit)?;
            let dir = transcript_dir(&dir, &meta)?;
            let mut edits = history(&dir)?;
            if edit["kind"] == "undo" {
                edits.pop();
            } else {
                edits.push(edit.clone());
            }
            meta["editVersion"] = edits.len().into();
            write(&dir.join("edits.json"), &Value::Array(edits), LARGE)?;
        }
        "meeting:delete" => {
            if meta["state"] == "running" {
                return Err("MEETING_IN_PROGRESS".into());
            }
            fs::remove_dir_all(&dir).map_err(message)?;
            return Ok(true.into());
        }
        "meeting:export" => {
            drop(guard);
            let format = string(arg(args, 1)?)?;
            if !matches!(format, "txt" | "md" | "srt" | "vtt") {
                return Err(INVALID.into());
            }
            if meta["untimed"] == true && matches!(format, "srt" | "vtt") {
                return Err("MEETING_NO_TIMING".into());
            }
            let body = string(arg(args, 2)?)?;
            let title = meta["title"]
                .as_str()
                .filter(|s| !s.is_empty())
                .unwrap_or(id)
                .replace(['\\', '/', ':', '*', '?', '"', '<', '>', '|'], "_")
                .chars()
                .take(60)
                .collect::<String>();
            let suffix = if args.get(3).and_then(Value::as_str) == Some("minutes") {
                "-minutes"
            } else {
                ""
            };
            let dialog = app
                .dialog()
                .file()
                .set_file_name(format!("{title}{suffix}.{format}"))
                .add_filter(format.to_uppercase(), &[format]);
            let Some(path) = dialog.blocking_save_file() else {
                return Ok(Value::Null);
            };
            let path = path.into_path().map_err(message)?;
            atomic_write(&path, body.as_bytes())?;
            return Ok(path.to_string_lossy().to_string().into());
        }
        _ => return Err(INVALID.into()),
    }
    write(&dir.join("meeting.json"), &meta, LARGE)?;
    Ok(meta)
}

pub fn begin_realtime_session(data: &Path, config: &mut Value) -> Result<Option<String>, String> {
    let settings = read(&data.join("settings.json"), LARGE)?;
    if settings["recording"]["keepAudio"] != true {
        return Ok(None);
    }
    begin_session(data, config).map(Some)
}

pub fn begin_session(data: &Path, config: &mut Value) -> Result<String, String> {
    let _guard = WRITER.lock().map_err(message)?;
    let root = data.join("meetings");
    if fs::symlink_metadata(&root).is_ok_and(|meta| !meta.is_dir()) {
        return Err(INVALID.into());
    }
    let source = string(&config["sourceLanguage"])?;
    let target = config["targetLanguages"][0].as_str().unwrap_or("none");
    let now = Local::now();
    let id = format!(
        "{}-{}",
        now.format("%Y%m%d-%H%M%S"),
        &Uuid::new_v4().to_string()[..8]
    );
    let count = list(&root, None)?
        .iter()
        .filter(|meta| {
            meta["startedAtMs"]
                .as_i64()
                .and_then(|t| Local.timestamp_millis_opt(t).single())
                .is_some_and(|t| t.date_naive() == now.date_naive())
        })
        .count();
    let mut meta = json!({"meetingId":id,"title":"","titleIsCustom":false,
    "startedAtMs":now.timestamp_millis(),"daySequence":count,"segmentCount":0,
    "sourceLanguage":source,"targetLanguage":target,"state":"running","durationMs":0});
    let dir = root.join(&id);
    if config["game"].is_object() {
        meta["sourceKind"] = "game".into();
        meta["gameId"] = string(&config["game"]["id"])?.into();
        meta["title"] = string(&config["game"]["name"])?.into();
        meta["titleIsCustom"] = true.into();
    } else if matches!(
        config["sourceKind"].as_str(),
        Some("conversation" | "browser")
    ) {
        meta["sourceKind"] = config["sourceKind"].clone();
    } else {
        meta["audioClock"] = "capture".into();
        meta["audioFile"] = "audio.mp3".into();
        config["recordingPath"] = json!(dir.join("audio.mp3"));
    }
    fs::create_dir_all(&root).map_err(message)?;
    fs::create_dir(&dir).map_err(message)?;
    write(&dir.join("meeting.json"), &meta, LARGE)?;
    Ok(id)
}

pub fn abandon(data: &Path, id: &str) -> Result<(), String> {
    let _guard = WRITER.lock().map_err(message)?;
    let dir = directory(&data.join("meetings"), id)?;
    let meta = read(&dir.join("meeting.json"), LARGE)?;
    if meta["state"] == "running"
        && meta["meetingId"] == id
        && !dir.join("segments.jsonl").exists()
        && !dir.join("audio.mp3").exists()
    {
        fs::remove_file(dir.join("meeting.json")).map_err(message)?;
        fs::remove_dir(dir).map_err(message)?;
    }
    Ok(())
}

pub fn record(data: &Path, id: &str, segment: &Value) -> Result<(), String> {
    if segment["isFinal"] != true {
        return Ok(());
    }
    let _guard = WRITER.lock().map_err(message)?;
    let dir = directory(&data.join("meetings"), id)?;
    let path = dir.join("segments.jsonl");
    if fs::symlink_metadata(&path).is_ok_and(|meta| !meta.is_file()) {
        return Err(INVALID.into());
    }
    let mut stored = segment.clone();
    if let Some(targets) = stored["translations"].as_array_mut() {
        for target in targets {
            if target["state"] == "pending" {
                target.as_object_mut().ok_or(INVALID)?.remove("text");
            }
        }
    }
    let mut bytes = serde_json::to_vec(&stored).map_err(message)?;
    bytes.push(b'\n');
    let mut options = fs::OpenOptions::new();
    options.append(true).create(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    use std::io::Write;
    options
        .open(path)
        .and_then(|mut file| file.write_all(&bytes))
        .map_err(message)
}

pub fn finish(data: &Path, id: &str, interrupted: bool) -> Result<(), String> {
    finish_at(data, id, interrupted, Local::now().timestamp_millis())
}

pub fn recover_meetings(data: &Path) {
    let root = data.join("meetings");
    if !fs::symlink_metadata(&root).is_ok_and(|meta| meta.is_dir()) {
        return;
    }
    let entries = match fs::read_dir(&root) {
        Ok(entries) => entries,
        Err(error) => {
            eprintln!("meeting recovery: {error}");
            return;
        }
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(id) = name.to_str() else {
            continue;
        };
        let Ok(dir) = directory(&root, id) else {
            continue;
        };
        let path = dir.join("meeting.json");
        let Ok(mut meta) = read(&path, LARGE) else {
            continue;
        };
        if meta["meetingId"] != id || meta["state"] != "running" {
            continue;
        }
        let started = meta["startedAtMs"].as_i64().unwrap_or_default();
        let duration = meta["audioFile"]
            .as_str()
            .and_then(|name| audio(&dir, name))
            .flatten()
            .and_then(|ms| i64::try_from(ms).ok())
            .or_else(|| meta["audioDurationMs"].as_i64());
        let ended = started.saturating_add(duration.unwrap_or_default());
        if let Err(error) = finish_at(data, id, true, ended) {
            eprintln!("meeting recovery: {error}");
            meta["state"] = json!("interrupted");
            meta["endedAtMs"] = ended.into();
            if let Err(error) = write(&path, &meta, LARGE) {
                eprintln!("meeting recovery metadata: {error}");
            }
        }
    }
}

fn finish_at(data: &Path, id: &str, interrupted: bool, stopped_at: i64) -> Result<(), String> {
    let _guard = WRITER.lock().map_err(message)?;
    let root = data.join("meetings");
    let mut meta = metadata(&root, id)?;
    if meta["state"] != "running" {
        return Ok(());
    }
    let dir = directory(&root, id)?;
    let rows = segments(&transcript_dir(&dir, &meta)?, None)?;
    let mut duration = meta["audioDurationMs"].as_i64().unwrap_or_else(|| {
        stopped_at.saturating_sub(meta["startedAtMs"].as_i64().unwrap_or_default())
    });
    let mut ended = stopped_at;
    if let Some(start) = rows.first().and_then(|row| row["startedAtMs"].as_i64()) {
        let end = rows
            .iter()
            .filter_map(|row| {
                row["endedAtMs"]
                    .as_i64()
                    .or_else(|| row["startedAtMs"].as_i64())
            })
            .max()
            .unwrap_or(start);
        duration = end.saturating_sub(start);
        ended = meta["startedAtMs"]
            .as_i64()
            .unwrap_or_default()
            .saturating_add(end);
        meta["contentStartedAtMs"] = start.into();
        meta["contentEndedAtMs"] = end.into();
    }
    meta["segmentCount"] = rows.len().into();
    meta["endedAtMs"] = ended.into();
    meta["durationMs"] = duration.max(0).into();
    meta["state"] = if interrupted {
        "interrupted"
    } else {
        "completed"
    }
    .into();
    write(&dir.join("meeting.json"), &meta, LARGE)
}

#[cfg(test)]
#[test]
fn startup_recovers_interrupted_meeting() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path();
    let id = begin_session(data, &mut json!({"sourceLanguage":"en","sourceKind":"conversation"}))
        .unwrap();
    record(data, &id, &json!({
        "segmentId":"speech","startedAtMs":500,"endedAtMs":1500,"sourceText":"Hello","isFinal":true
    })).unwrap();

    recover_meetings(data);

    let meta = metadata(&data.join("meetings"), &id).unwrap();
    assert_eq!(meta["state"], "interrupted");
    assert_eq!(meta["segmentCount"], 1);
    assert_eq!(meta["durationMs"], 1000);
}

#[cfg(test)]
#[test]
fn meeting_search_ignores_superseded_generations() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path();
    let id = begin_session(data, &mut json!({"sourceLanguage":"en","sourceKind":"conversation"}))
        .unwrap();
    record(data, &id, &json!({
        "segmentId":"speech","startedAtMs":500,"sourceText":"Hello","isFinal":true
    })).unwrap();
    let first = begin_meeting_search();
    let latest = begin_meeting_search();
    let params = [json!("hello")];

    assert_eq!(search_meetings(data, &params, first).unwrap(), json!([]));
    assert_eq!(search_meetings(data, &params, latest).unwrap()[0]["meetingId"], id);
}
