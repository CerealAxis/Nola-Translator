mod v8;

use super::{Reply, STORAGE_KEYS};
use base64::{engine::general_purpose::STANDARD, Engine};
use leveldb_core::{parse_log_bytes, parse_table_bytes, Record};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs::{self, File},
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::Mutex,
};
use v8::Bytes;

static DOCUMENTS: Mutex<Vec<File>> = Mutex::new(Vec::new());
const INVALID: &str = "Unreadable legacy storage";
const CHUNK: usize = 1024 * 1024;

type Records = HashMap<Vec<u8>, Record>;

// A database can contain a key in both an SSTable and a newer log. Honor
// deletion records so that previously removed drafts cannot come back.
fn records(path: &Path) -> Result<Records, String> {
    let mut latest = Records::new();
    if !path.try_exists().map_err(|_| INVALID)? {
        return Ok(latest);
    }
    if path.is_symlink() || path.parent().is_some_and(Path::is_symlink) {
        return Err(INVALID.into());
    }
    for entry in fs::read_dir(path).map_err(|_| INVALID)? {
        let entry = entry.map_err(|_| INVALID)?;
        let file = entry.path();
        let parse = match file.extension().and_then(|s| s.to_str()) {
            Some("log") => parse_log_bytes,
            Some("ldb" | "sst") => parse_table_bytes,
            _ => continue,
        };
        if !entry.file_type().is_ok_and(|t| t.is_file()) {
            return Err(INVALID.into());
        }
        let bytes = fs::read(&file).map_err(|_| INVALID)?;
        for row in parse(&bytes, &file).map_err(|_| INVALID)? {
            if latest.get(&row.key).is_none_or(|old| old.seq < row.seq) {
                latest.insert(row.key.clone(), row);
            }
        }
    }
    latest.retain(|_, v| !v.deleted);
    Ok(latest)
}

fn string(data: &[u8]) -> Option<String> {
    match data.split_first()? {
        (0, raw) => v8::utf16(raw, u16::from_le_bytes),
        (1, raw) => Some(raw.iter().map(|b| char::from(*b)).collect()),
        _ => None,
    }
}

fn local(path: &Path) -> Result<Vec<[String; 2]>, String> {
    let allowed: HashMap<String, Vec<String>> =
        serde_json::from_str(STORAGE_KEYS).map_err(|_| INVALID)?;
    let mut result = vec![];
    for (raw, entry) in records(&path.join("Local Storage/leveldb"))? {
        let Some(name) = raw.strip_prefix(b"_file://\0").and_then(string) else {
            continue;
        };
        if allowed["keys"].contains(&name)
            || allowed["prefixes"].iter().any(|p| name.starts_with(p))
        {
            result.push([name, string(&entry.value).ok_or(INVALID)?]);
        }
    }
    Ok(result)
}

struct Blob {
    path: PathBuf,
    metadata: Value,
    size: usize,
}

fn blobs(root: &Path, db: u8, raw: &[u8]) -> Option<Vec<Blob>> {
    let mut input = Bytes(raw);
    let mut result = vec![];
    while !input.0.is_empty() {
        let kind = input.byte()?;
        let number = input.number()?;
        let mime = input.text()?;
        let size = input.number()?;
        let metadata = match kind {
            0 => Value::Null,
            1 => {
                let name = input.text()?;
                let modified = i64::try_from(input.number()? / 1000).ok()? - 11644473600000;
                json!({"name":name,"type":mime,"size":size,"lastModified":modified})
            }
            _ => return None,
        };
        let mut path = root.to_owned();
        for part in [
            "file__0.indexeddb.blob".to_owned(),
            format!("{db:x}"),
            format!("{:02x}", (number >> 8) & 255),
            format!("{number:x}"),
        ] {
            path.push(part);
            if path.is_symlink() {
                return None;
            }
        }
        if size > 0
            && !path
                .metadata()
                .is_ok_and(|m| m.is_file() && m.len() == size as u64)
        {
            return None;
        }
        result.push(Blob {
            path,
            metadata,
            size,
        });
    }
    Some(result)
}

fn session(raw: &[u8], blobs: &[Blob]) -> Option<Value> {
    let mut input = Bytes(raw);
    input.number()?;
    let external;
    let mut data = input.0;
    // Large values are wrapped by Blink as a final blob or a Snappy block.
    if let Some(header) = data.strip_prefix(&[0xff, 17, 1]) {
        let mut header = Bytes(header);
        let size = header.number()?;
        let blob = blobs.get(header.number()?)?;
        if blob.size != size || size > 128 * CHUNK || !blob.metadata.is_null() {
            return None;
        }
        external = fs::read(&blob.path).ok()?;
        data = &external;
    }
    let decoded;
    if let Some(compressed) = data.strip_prefix(&[0xff, 17, 2]) {
        if snap::raw::decompress_len(compressed).ok()? > 128 * CHUNK {
            return None;
        }
        decoded = snap::raw::Decoder::new().decompress_vec(compressed).ok()?;
        data = &decoded;
    }
    v8::decode(data)
}

fn draft(root: &Path, files: &mut Vec<File>) -> Reply {
    let db = records(&root.join("file__0.indexeddb.leveldb"))?;
    let database = db.iter().find_map(|(key, v)| {
        let mut key = Bytes(key.strip_prefix(&[0, 0, 0, 0, 201])?);
        if !matches!(key.text()?.as_str(), "file__0@1" | "file__0")
            || key.text()? != "nola-document-drafts"
        {
            return None;
        }
        v.value.first().copied()
    });
    let Some(database) = database else {
        return Ok(Value::Null);
    };
    let store = db
        .iter()
        .find_map(|(key, v)| {
            let mut key = Bytes(key.strip_prefix(&[0, database, 0, 0, 200])?);
            if key.text()? != "sessions" {
                return None;
            }
            v.value.first().copied()
        })
        .ok_or(INVALID)?;
    let mut key = vec![0, database, store, 1, 1, 7];
    key.extend("current".encode_utf16().flat_map(u16::to_be_bytes));
    let Some(row) = db.get(&key) else {
        return Ok(Value::Null);
    };
    key[3] = 3;
    let blobs = blobs(root, database, &db.get(&key).ok_or(INVALID)?.value).ok_or(INVALID)?;
    let mut data = session(&row.value, &blobs).ok_or(INVALID)?;
    for entry in data
        .get_mut("files")
        .and_then(Value::as_array_mut)
        .ok_or(INVALID)?
    {
        let index = entry["file"].as_u64().ok_or(INVALID)? as usize;
        let blob = blobs
            .get(index)
            .filter(|b| !b.metadata.is_null())
            .ok_or(INVALID)?;
        entry["file"] = blob.metadata.clone();
        files.push(File::open(&blob.path).map_err(|_| INVALID)?);
    }
    Ok(data)
}

pub fn handle(root: &Path, channel: &str, args: &[Value]) -> Reply {
    let mut files = DOCUMENTS.lock().map_err(|_| INVALID)?;
    match channel {
        "migration:open" => {
            files.clear();
            if !root.try_exists().map_err(|_| INVALID)? {
                return Ok(Value::Null);
            }
            if root.is_symlink() {
                return Err(INVALID.into());
            }
            let storage = local(root)?;
            let session = draft(&root.join("IndexedDB"), &mut files);
            Ok(
                json!({"storage":storage,"draftUnavailable":session.is_err(),"session":session.ok()}),
            )
        }
        "migration:chunk" => {
            let index = args.first().and_then(Value::as_u64).ok_or(INVALID)?;
            let offset = args.get(1).and_then(Value::as_u64).ok_or(INVALID)?;
            let file = files.get_mut(index as usize).ok_or(INVALID)?;
            file.seek(SeekFrom::Start(offset)).map_err(|_| INVALID)?;
            let mut buf = vec![];
            file.take(CHUNK as u64)
                .read_to_end(&mut buf)
                .map_err(|_| INVALID)?;
            Ok(Value::String(STANDARD.encode(buf)))
        }
        "migration:close" => {
            files.clear();
            Ok(Value::Null)
        }
        _ => Err("Invalid migration command".into()),
    }
}
