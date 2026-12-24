use crate::{data, Reply};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom, Write},
    path::Path,
    sync::Mutex,
};
use tempfile::NamedTempFile;
use uuid::Uuid;

const INVALID: &str = "DATA_BACKUP_INVALID";
const CHUNK: u64 = 1024 * 1024;

struct Upload {
    id: String,
    size: u64,
    written: u64,
    temp: NamedTempFile,
}

static UPLOAD: Mutex<Option<Upload>> = Mutex::new(None);

fn error(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn file_id(value: &Value) -> Result<&str, String> {
    let id = value.as_str().ok_or(INVALID)?;
    if Uuid::parse_str(id).is_ok_and(|uuid| uuid.to_string() == id) {
        Ok(id)
    } else {
        Err(INVALID.into())
    }
}

fn file_info(path: &Path) -> Result<u64, String> {
    let metadata = fs::symlink_metadata(path).map_err(error)?;
    if !metadata.is_file() || data::linked(&metadata) {
        return Err(INVALID.into());
    }
    Ok(metadata.len())
}

fn stage(root: &Path, files: &Path, value: &Value) -> Reply {
    let id = file_id(&value["id"])?;
    let size = value["size"].as_u64().ok_or(INVALID)?;
    let offset = value["offset"].as_u64().ok_or(INVALID)?;
    let encoded = value["data"].as_str().ok_or(INVALID)?;
    if encoded.len() > (CHUNK as usize).div_ceil(3) * 4 {
        return Err(INVALID.into());
    }
    let bytes = STANDARD.decode(encoded).map_err(error)?;
    let count = bytes.len() as u64;
    let end = offset
        .checked_add(count)
        .filter(|end| *end <= size)
        .ok_or(INVALID)?;
    if count > CHUNK || (count == 0 && size != 0) {
        return Err(INVALID.into());
    }

    let mut slot = UPLOAD.lock().map_err(error)?;
    if offset == 0 {
        let scratch = root.join("cache/tmp");
        fs::create_dir_all(&scratch).map_err(error)?;
        *slot = Some(Upload {
            id: id.into(),
            size,
            written: 0,
            temp: NamedTempFile::new_in(scratch).map_err(error)?,
        });
    }
    let item = slot
        .as_mut()
        .filter(|item| item.id == id && item.size == size && item.written == offset)
        .ok_or(INVALID)?;
    if let Err(failure) = item.temp.write_all(&bytes) {
        slot.take();
        return Err(error(failure));
    }
    item.written = end;
    if end == size {
        let item = slot.take().ok_or(INVALID)?;
        item.temp.as_file().sync_all().map_err(error)?;
        fs::create_dir_all(files).map_err(error)?;
        item.temp.persist_noclobber(files.join(id)).map_err(error)?;
    }
    Ok(Value::Null)
}

fn read_file(files: &Path, value: &Value) -> Reply {
    let path = files.join(file_id(&value["id"])?);
    let size = file_info(&path)?;
    let offset = value["offset"]
        .as_u64()
        .filter(|offset| *offset <= size)
        .ok_or(INVALID)?;
    let mut file = File::open(path).map_err(error)?;
    file.seek(SeekFrom::Start(offset)).map_err(error)?;
    let mut chunk = vec![0; CHUNK.min(size - offset) as usize];
    file.read_exact(&mut chunk).map_err(error)?;
    Ok(json!(STANDARD.encode(chunk)))
}

fn save(session: &Path, files: &Path, value: &Value) -> Reply {
    let entries = value["files"].as_array().ok_or(INVALID)?;
    let mut retained = HashSet::new();
    for entry in entries {
        let id = file_id(&entry["file"]["id"])?;
        if Some(file_info(&files.join(id))?) != entry["file"]["size"].as_u64() {
            return Err(INVALID.into());
        }
        retained.insert(id);
    }
    data::durable(session, value)?;
    if let Ok(items) = fs::read_dir(files) {
        for item in items.flatten() {
            if let Some(id) = item.file_name().to_str() {
                if !retained.contains(id) && Uuid::parse_str(id).is_ok() {
                    let _ = fs::remove_file(item.path());
                }
            }
        }
    }
    Ok(Value::Null)
}

pub(crate) fn handle(root: &Path, name: &str, value: &Value) -> Reply {
    let folder = root.join("document-drafts");
    let session = folder.join("session.json");
    let files = folder.join("files");
    match name {
        "document-drafts:load" => match File::open(session) {
            Ok(file) => serde_json::from_reader(io::BufReader::new(file)).map_err(error),
            Err(failure) if failure.kind() == io::ErrorKind::NotFound => Ok(Value::Null),
            Err(failure) => Err(error(failure)),
        },
        "document-drafts:write-file" => stage(root, &files, value),
        "document-drafts:read-file" => read_file(&files, value),
        "document-drafts:save" => save(&session, &files, value),
        _ => Err(INVALID.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn draft_commit_preserves_the_previous_snapshot_on_missing_file() {
        let root = tempfile::tempdir().unwrap();
        let id = Uuid::new_v4().to_string();
        let bytes = vec![42; CHUNK as usize];
        let file = json!({ "id": id, "size": CHUNK + 1 });
        let original = json!({ "files": [{ "file": file, "translations": { "0": "Draft" } }] });
        let start =
            json!({ "id": id, "offset": 0, "size": CHUNK + 1, "data": STANDARD.encode(&bytes) });
        handle(root.path(), "document-drafts:write-file", &start).unwrap();
        assert!(handle(root.path(), "document-drafts:save", &original).is_err());
        let end =
            json!({ "id": id, "offset": CHUNK, "size": CHUNK + 1, "data": STANDARD.encode([43]) });
        handle(root.path(), "document-drafts:write-file", &end).unwrap();
        handle(root.path(), "document-drafts:save", &original).unwrap();
        let missing =
            json!({ "files": [{ "file": { "id": Uuid::new_v4().to_string(), "size": 0 } }] });
        assert!(handle(root.path(), "document-drafts:save", &missing).is_err());
        assert_eq!(
            handle(root.path(), "document-drafts:load", &Value::Null).unwrap(),
            original
        );
        let tail = handle(
            root.path(),
            "document-drafts:read-file",
            &json!({ "id": id, "offset": CHUNK }),
        )
        .unwrap();
        assert_eq!(tail, STANDARD.encode([43]));
    }
}
