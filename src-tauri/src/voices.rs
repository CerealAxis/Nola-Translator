mod assets;
mod provider;
use crate::Reply;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::{fs, path::Path};
use tauri::AppHandle;
use uuid::Uuid;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}
fn id(v: &Value) -> Result<&str, String> {
    v.as_str()
        .filter(|s| crate::valid_id(s))
        .ok_or_else(|| "voiceMissing".into())
}
fn revision(v: &Value) -> Result<i64, String> {
    v.as_i64()
        .filter(|n| *n > 0)
        .ok_or_else(|| "voiceRevisionConflict".into())
}
fn open(root: &Path) -> Result<Connection, String> {
    fs::create_dir_all(root).map_err(err)?;
    let db = Connection::open(root.join("voices.sqlite3")).map_err(err)?;
    db.execute_batch("PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS voice_profiles(
        id TEXT PRIMARY KEY, revision INTEGER NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL,
        default_language TEXT, metadata_json TEXT NOT NULL, consent_json TEXT, license_json TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
      CREATE TABLE IF NOT EXISTS voice_profile_revisions(
        profile_id TEXT NOT NULL REFERENCES voice_profiles(id), revision INTEGER NOT NULL,
        snapshot_json TEXT NOT NULL, PRIMARY KEY(profile_id, revision));
      CREATE TABLE IF NOT EXISTS voice_assets(
        id TEXT PRIMARY KEY, profile_id TEXT NOT NULL, role TEXT NOT NULL, relative_path TEXT NOT NULL UNIQUE,
        mime TEXT NOT NULL, sha256 TEXT NOT NULL, duration_ms REAL, bytes INTEGER NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS voice_bindings(
        id TEXT NOT NULL, revision INTEGER NOT NULL, profile_id TEXT NOT NULL, profile_revision INTEGER NOT NULL,
        snapshot_json TEXT NOT NULL, PRIMARY KEY(id, revision));
      CREATE TABLE IF NOT EXISTS voice_samples(
        profile_id TEXT NOT NULL, profile_revision INTEGER NOT NULL, asset_id TEXT NOT NULL REFERENCES voice_assets(id),
        transcript TEXT NOT NULL, PRIMARY KEY(profile_id, profile_revision));
      CREATE TABLE IF NOT EXISTS tts_generations(
        id TEXT PRIMARY KEY, request_json TEXT NOT NULL, state TEXT NOT NULL, output_asset_id TEXT,
        error_code TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);").map_err(err)?;
    Ok(db)
}
fn profile(db: &Connection, profile_id: &str, rev: Option<i64>) -> Reply {
    let raw=db.query_row("SELECT r.snapshot_json,p.deleted_at,s.asset_id,s.transcript
        FROM voice_profiles p INNER JOIN voice_profile_revisions r ON p.id=r.profile_id AND r.revision=COALESCE(?2,p.revision)
        LEFT JOIN voice_samples s ON s.profile_id=p.id AND s.profile_revision=r.revision WHERE p.id=?1",
        params![profile_id,rev],|row|Ok((row.get::<_,String>(0)?,row.get::<_,Option<String>>(1)?,row.get::<_,Option<String>>(2)?,row.get::<_,Option<String>>(3)?)))
        .optional().map_err(err)?;
    let Some((body, deleted, asset, transcript)) = raw else {
        return Ok(Value::Null);
    };
    let mut data: Value = serde_json::from_str(&body).map_err(err)?;
    if let Some(date) = deleted {
        data["deletedAt"] = json!(date)
    }
    if let Some(asset) = asset.filter(|_| data["lockedSampleAssetId"].is_null()) {
        data["lockedSampleAssetId"] = json!(asset);
        data["representations"]
            .as_array_mut()
            .ok_or("voiceMissing")?
            .push(json!({"kind":"reference-audio","assetId":asset,"transcript":transcript}));
    }
    Ok(data)
}
fn bindings(db: &Connection, profile_id: &str, rev: i64) -> Reply {
    let mut statement = db
        .prepare(
            "SELECT snapshot_json FROM voice_bindings b WHERE profile_id=? AND profile_revision=?
      AND revision=(SELECT MAX(revision) FROM voice_bindings WHERE id=b.id)",
        )
        .map_err(err)?;
    let rows = statement
        .query_map(params![profile_id, rev], |row| row.get::<_, String>(0))
        .map_err(err)?;
    let mut list = vec![];
    for row in rows {
        list.push(serde_json::from_str::<Value>(&row.map_err(err)?).map_err(err)?)
    }
    Ok(Value::Array(list))
}
fn save_binding(db: &Connection, b: &Value) -> Reply {
    db.execute(
        "INSERT INTO voice_bindings VALUES(?,?,?,?,?)",
        params![
            id(&b["id"])?,
            revision(&b["revision"])?,
            id(&b["profileId"])?,
            revision(&b["profileRevision"])?,
            b.to_string()
        ],
    )
    .map_err(err)?;
    Ok(b.clone())
}
fn recipe(profile: &Value) -> Option<&Value> {
    profile["representations"]
        .as_array()?
        .iter()
        .find(|r| r["kind"] == "design-recipe")
}
fn save(
    db: &mut Connection,
    input: &Value,
    expected: &Value,
    binding: &Value,
    remove: bool,
) -> Reply {
    let tx = db
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(err)?;
    let key = id(if remove { input } else { &input["id"] })?;
    let last = profile(&tx, key, None)?;
    if remove && last.is_null() {
        return Err("voiceMissing".into());
    }
    if last["revision"] != *expected || !last["deletedAt"].is_null() {
        return Err("voiceRevisionConflict".into());
    }
    let mut next = if remove { last.clone() } else { input.clone() };
    let date = now();
    let rev = last["revision"].as_i64().unwrap_or(0) + 1;
    next["revision"] = json!(rev);
    next["createdAt"] = json!(last["createdAt"].as_str().unwrap_or(&date));
    next["updatedAt"] = json!(date);
    if remove {
        next["deletedAt"] = json!(date)
    }
    if last["kind"] == "design" && recipe(&last) != recipe(&next) {
        next.as_object_mut()
            .ok_or("voiceMissing")?
            .remove("lockedSampleAssetId");
        let reps = next["representations"]
            .as_array_mut()
            .ok_or("voiceMissing")?;
        reps.retain(|v| {
            v["kind"] != "reference-audio" || v["assetId"] != last["lockedSampleAssetId"]
        });
        for r in reps.iter_mut().filter(|r| r["kind"] == "design-recipe") {
            r.as_object_mut()
                .ok_or("voiceMissing")?
                .remove("renderedSampleAssetId");
        }
    }
    let body = next.to_string();
    tx.execute("INSERT INTO voice_profiles VALUES(?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,name=excluded.name,kind=excluded.kind,
        default_language=excluded.default_language,metadata_json=excluded.metadata_json,
        consent_json=excluded.consent_json,license_json=excluded.license_json,
        updated_at=excluded.updated_at,deleted_at=excluded.deleted_at",
        params![key,rev,next["name"].as_str(),next["kind"].as_str(),next["defaultLanguage"].as_str(),body,
            next.get("consent").map(Value::to_string),next.get("license").map(Value::to_string),next["createdAt"].as_str(),date,next["deletedAt"].as_str()]).map_err(err)?;
    tx.execute(
        "INSERT INTO voice_profile_revisions VALUES(?,?,?)",
        params![key, rev, body],
    )
    .map_err(err)?;
    if !binding.is_null() {
        let mut b = binding.clone();
        b["profileId"] = json!(key);
        b["profileRevision"] = json!(rev);
        save_binding(&tx, &b)?;
    }
    if !last.is_null()
        && last["representations"] == next["representations"]
        && last["primaryReferenceAssetId"] == next["primaryReferenceAssetId"]
        && next["deletedAt"].is_null()
    {
        let mut saved = bindings(&tx, key, rev - 1)?;
        for item in saved.as_array_mut().unwrap() {
            item["id"] = json!(Uuid::new_v4().to_string());
            item["revision"] = json!(1);
            item["profileRevision"] = json!(rev);
            save_binding(&tx, item)?;
        }
    }
    tx.commit().map_err(err)?;
    Ok(next)
}
fn lock_sample(
    db: &Connection,
    profile_id: &str,
    rev: i64,
    asset: &str,
    text: &str,
) -> Result<(), String> {
    db.execute("INSERT INTO voice_samples VALUES(?,?,?,?) ON CONFLICT(profile_id,profile_revision) DO NOTHING",params![profile_id,rev,asset,text]).map_err(err)?;
    Ok(())
}
fn finish(
    root: &Path,
    db: &mut Connection,
    generation: &str,
    audio: &Value,
    failure: &Value,
) -> Reply {
    let tx = db.transaction().map_err(err)?;
    let raw: String = tx
        .query_row(
            "SELECT request_json FROM tts_generations WHERE id=? AND state='queued'",
            [generation],
            |r| r.get(0),
        )
        .map_err(err)?;
    let request: Value = serde_json::from_str(&raw).map_err(err)?;
    let mut output = None;
    if let Some(audio) = audio.as_str() {
        let asset = assets::write(&tx, root, generation, "output", assets::decode(audio)?)?;
        output = Some(id(&asset["id"])?.to_owned());
        let cond = &request["conditioning"];
        if let (Some(profile), Some(rev)) = (
            request["profileId"].as_str(),
            request["profileRevision"].as_i64(),
        ) {
            if cond["kind"] == "design" {
                lock_sample(
                    &tx,
                    profile,
                    rev,
                    id(&asset["id"])?,
                    request["text"].as_str().ok_or("voiceMissing")?,
                )?
            }
            if cond["kind"] == "provider-voice" {
                let mut saved = bindings(&tx, profile, rev)?;
                if let Some(b) = saved.as_array_mut().unwrap().iter_mut().find(|item| {
                    item["id"] == cond["bindingId"]
                        && item["voiceId"] == cond["voiceId"]
                        && item["activatedAt"].is_null()
                }) {
                    b["revision"] = json!(revision(&b["revision"])? + 1);
                    b["activatedAt"] = json!(now());
                    save_binding(&tx, b)?;
                }
            }
        }
    }
    let state = if output.is_some() {
        "complete"
    } else if failure == "cancelled" {
        "cancelled"
    } else {
        "failed"
    };
    tx.execute(
        "UPDATE tts_generations SET state=?,output_asset_id=?,error_code=?,updated_at=? WHERE id=?",
        params![state, output, failure.as_str(), now(), generation],
    )
    .map_err(err)?;
    tx.commit().map_err(err)?;
    Ok(Value::Null)
}
pub async fn handle(app: &AppHandle, root: &Path, channel: &str, args: &[Value]) -> Reply {
    let get = |i: usize| args.get(i).unwrap_or(&Value::Null);
    let (a, b, c) = (get(0), get(1), get(2));
    if matches!(channel, "voices:scope" | "voices:provider") {
        return provider::handle(app, a, b).await;
    }
    let mut db = open(root)?;
    let root = &root.join("voices");
    match channel {
        "voices:list" => {
            let mut statement = db
                .prepare("SELECT id FROM voice_profiles ORDER BY updated_at DESC")
                .map_err(err)?;
            let rows = statement
                .query_map([], |row| row.get::<_, String>(0))
                .map_err(err)?;
            let mut list = vec![];
            for row in rows {
                list.push(profile(&db, &row.map_err(err)?, None)?)
            }
            Ok(Value::Array(list))
        }
        "voices:profile" => profile(&db, id(a)?, b.as_i64()),
        "voices:save" | "voices:delete" => save(&mut db, a, b, c, channel == "voices:delete"),
        "voices:bindings" => bindings(&db, id(a)?, revision(b)?),
        "voices:bind" => save_binding(&db, a),
        "voices:asset" => assets::asset(&db, id(a)?),
        "voices:audio" => assets::audio(&db, root, id(a)?),
        "voices:import-audio" => {
            assets::import(app, &db, root, id(a)?, b.as_str().ok_or("ASSET_INVALID")?)
        }
        "voices:sample" => {
            let asset = assets::write(
                &db,
                root,
                id(a)?,
                "sample",
                assets::decode(c.as_str().ok_or("ASSET_INVALID")?)?,
            )?;
            lock_sample(
                &db,
                id(a)?,
                revision(b)?,
                id(&asset["id"])?,
                get(3).as_str().ok_or("voiceMissing")?,
            )?;
            Ok(asset)
        }
        "voices:enqueue" => {
            let key = Uuid::new_v4().to_string();
            db.execute(
                "INSERT INTO tts_generations VALUES(?,?, 'queued',NULL,NULL,?,?)",
                params![key, a.to_string(), now(), now()],
            )
            .map_err(err)?;
            Ok(json!(key))
        }
        "voices:finish" => finish(root, &mut db, id(a)?, b, c),
        _ => Err("INVALID_ARGUMENT".into()),
    }
}
