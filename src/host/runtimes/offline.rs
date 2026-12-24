//! Selection tokens bind native paths and extracted ZIPs to a single operation.
use super::*;
use std::{collections::HashSet, process::Stdio};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use tempfile::TempDir;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

#[derive(Default)]
pub(super) struct State {
    pub task: Value,
    destination: Option<(String, PathBuf)>,
    selection: Option<(String, Source)>,
}

enum Source {
    Local(PathBuf, Value),
    Bundle(TempDir),
}

fn idle() -> Value {
    json!({"state":"idle","phase":"check","current":0,"total":0})
}

fn ids(request: &Value, field: &str, limit: usize) -> Result<Vec<String>> {
    let items = request[field].as_array().ok_or("invalidPackage")?;
    if items.len() > limit {
        return Err("invalidPackage".into());
    }
    let mut ids = HashSet::new();
    for item in items {
        let id = item.as_str().ok_or("invalidPackage")?;
        if id.is_empty() || id.len() > 256 || !ids.insert(id) {
            return Err("invalidPackage".into());
        }
        if field == "runtimeIds" {
            catalog::entry(id)?;
        }
    }
    Ok(items
        .iter()
        .map(|s| s.as_str().unwrap().to_owned())
        .collect())
}

fn read_manifest(path: &Path, max: u64) -> Result {
    if !path
        .symlink_metadata()
        .is_ok_and(|m| m.is_file() && m.len() <= max)
    {
        return Err("invalidPackage".into());
    }
    Ok(read_json(path))
}

fn selected_path(app: &AppHandle, kind: &str, raw: Option<&Value>) -> Result<Option<PathBuf>> {
    let path = if let Some(s) = raw.and_then(Value::as_str) {
        PathBuf::from(s.trim().trim_matches('"'))
    } else {
        let dialog = app.dialog().file();
        let selection = match kind {
            "directory" => dialog.blocking_pick_folder(),
            "file" => dialog
                .add_filter("GGUF / NeMo", &["gguf", "nemo"])
                .blocking_pick_file(),
            "bundle" => dialog.add_filter("Nola ZIP", &["zip"]).blocking_pick_file(),
            _ => return Err("invalidConfiguration".into()),
        };
        let Some(selected) = selection else {
            return Ok(None);
        };
        selected.into_path().map_err(err)?
    };
    if !path.is_absolute()
        || (kind == "directory" && !path.is_dir())
        || (kind != "directory" && !path.is_file())
    {
        return Err("invalidConfiguration".into());
    }
    Ok(Some(path))
}

async fn worker(mut cmd: Command, request: Option<Value>, phase: &str) -> Result {
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
        .map_err(err)?;
    if let Some(request) = request {
        let mut input = child.stdin.take().ok_or("failed")?;
        input
            .write_all(format!("{request}\n").as_bytes())
            .await
            .map_err(err)?;
    }
    let mut lines = BufReader::new(child.stdout.take().ok_or("failed")?).lines();
    let mut result = None;
    while let Some(line) = lines.next_line().await.map_err(err)? {
        if line.is_empty() {
            continue;
        }
        if line.len() > 1024 * 1024 {
            return Err("invalidPackage".into());
        }
        let mut value: Value = serde_json::from_str(&line).map_err(err)?;
        match value["type"].as_str() {
            Some("result") => result = Some(value["result"].take()),
            Some("error") => return Err(value["issue"].as_str().unwrap_or("failed").into()),
            _ => progress(
                value["phase"].as_str().unwrap_or(phase),
                value["current"].as_u64().unwrap_or_default(),
                value["total"].as_u64().unwrap_or_default(),
                value["detail"].as_str().unwrap_or_default(),
            ),
        }
    }
    if !child.wait().await.map_err(err)?.success() {
        return Err("invalidPackage".into());
    }
    if phase == "check" {
        result.ok_or_else(|| "failed".into())
    } else {
        Ok(Value::Null)
    }
}

async fn models(app: &AppHandle, root: &Path, mut request: Value) -> Result {
    let cmd = engine::command(app, "nola_translator_engine.offline_models")?;
    request["network"] = network(app);
    request["modelRoot"] = json!(root.join("models"));
    worker(cmd, Some(request), "check").await
}

async fn archive(app: &AppHandle, mode: &str, from: &Path, to: &Path) -> Result<()> {
    let mut cmd = python(app);
    cmd.args(["-c", include_str!("archive.py"), mode])
        .arg(from)
        .arg(to);
    worker(cmd, None, mode).await?;
    Ok(())
}

fn wheel(name: &str) -> bool {
    name.ends_with(".whl")
        && name.len() <= 256
        && !name.starts_with('.')
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"+_.-".contains(&b))
}

async fn validate(
    app: &AppHandle,
    entry: &catalog::Entry,
    folder: &Path,
    resource: &Value,
    lock: &Path,
) -> Result<u64> {
    if resource["kind"] != entry.marker_kind() {
        return Err("invalidPackage".into());
    }
    let files = resource["files"].as_array().ok_or("invalidPackage")?;
    if files.len() > 512 || files.len() != std::fs::read_dir(folder).map_err(err)?.count() {
        return Err("invalidPackage".into());
    }
    let mut names = HashSet::new();
    let mut total = 0;
    for file in files {
        let name = file["name"].as_str().ok_or("invalidPackage")?;
        let pinned = entry.parts.iter().any(|p| {
            p["name"] == name && p["sha256"] == file["sha256"] && p["bytes"] == file["bytes"]
        });
        if !names.insert(name) || !pinned && !(entry.kind == "engine" && wheel(name)) {
            return Err("invalidPackage".into());
        }
        let path = folder.join(name);
        if !path.symlink_metadata().is_ok_and(|m| m.is_file())
            || install::digest(&path).await? != *file
        {
            return Err("checksumMismatch".into());
        }
        total += file["bytes"].as_u64().ok_or("invalidPackage")?;
    }
    if entry.parts.iter().any(|p| {
        !files
            .iter()
            .any(|f| f["name"] == p["name"] && f["sha256"] == p["sha256"])
    }) {
        return Err("missingFiles".into());
    }
    if entry.kind == "engine" {
        let mut cmd = python(app);
        cmd.args(["-c", include_str!("wheel_lock.py")])
            .arg(folder)
            .arg(lock)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::inherit());
        let mut child = cmd.spawn().map_err(err)?;
        let input =
            json!({"files":files,"requirements":entry.item["requirements"],"pinned":entry.parts});
        child
            .stdin
            .take()
            .ok_or("failed")?
            .write_all(input.to_string().as_bytes())
            .await
            .map_err(err)?;
        if !child.wait().await.map_err(err)?.success() {
            return Err("invalidPackage".into());
        }
    }
    Ok(total)
}

async fn inspect(app: &AppHandle, root: &Path, source: &Source, install_now: bool) -> Result {
    let mut items = Vec::new();
    let mut issues = Vec::new();
    match source {
        Source::Local(path, repo) => {
            let mut request = json!({"operation":"inspect","source":path,"localImport":true});
            if !repo.is_null() {
                request["repo"] = repo.clone();
            }
            let response = models(app, root, request.clone()).await?;
            if !install_now {
                return Ok(response);
            }
            if response["compatible"] != true
                || response["issues"].as_array().is_some_and(|x| !x.is_empty())
            {
                return Err("incompatible".into());
            }
            request["operation"] = json!("install");
            return models(app, root, request).await;
        }
        Source::Bundle(bundle) => {
            let base = bundle.path();
            let manifest = read_manifest(&base.join("manifest.json"), 64 * 1024)?;
            if manifest["format"] != "nola-offline"
                || manifest["version"] != 1
                || manifest["platform"] != catalog::target()
                || manifest["appVersion"] != env!("CARGO_PKG_VERSION")
            {
                return Err("incompatible".into());
            }
            let model_ids = ids(&manifest, "modelIds", 16)?;
            let runtime_ids = ids(&manifest, "runtimeIds", 4)?;
            if !model_ids.is_empty() {
                let preview =
                    models(app, root, json!({"operation":"inspect","source":base})).await?;
                let models = preview["items"].as_array().ok_or("invalidPackage")?;
                if models.len() != model_ids.len()
                    || model_ids
                        .iter()
                        .any(|id| !models.iter().any(|m| m["id"] == *id))
                {
                    return Err("invalidPackage".into());
                }
                items.extend_from_slice(models);
                issues.extend_from_slice(preview["issues"].as_array().ok_or("invalidPackage")?);
            }
            let locks = tempfile::tempdir().map_err(err)?;
            let runtimes = base.join("runtimes");
            if !runtime_ids.is_empty() {
                let resources =
                    read_manifest(&runtimes.join("runtime-resources.json"), 4 * 1024 * 1024)?;
                if resources["version"] != 1
                    || resources["platform"] != format!("{}-cp312", catalog::target())
                {
                    return Err("incompatible".into());
                }
                let files = resources["resources"].as_array().ok_or("invalidPackage")?;
                if files.len() != runtime_ids.len() {
                    return Err("invalidPackage".into());
                }
                for id in &runtime_ids {
                    let entry = catalog::entry(id)?;
                    let resource = files
                        .iter()
                        .find(|v| v["id"] == *id)
                        .ok_or("missingFiles")?;
                    let bytes = validate(
                        app,
                        entry,
                        &runtimes.join(id),
                        resource,
                        &locks.path().join(id),
                    )
                    .await?;
                    items.push(json!({"kind":"runtime","id":id,"name":entry.item["name"],"bytes":bytes,"status":"ready"}));
                }
            }
            let total: u64 = items
                .iter()
                .filter(|item| item["status"] != "installed")
                .filter_map(|item| item["bytes"].as_u64())
                .sum();
            let ok = !items.is_empty()
                && issues.is_empty()
                && items.iter().all(|v| v["status"] != "invalid");
            if install_now {
                if !ok {
                    return Err("incompatible".into());
                }
                if !model_ids.is_empty() {
                    models(
                        app,
                        root,
                        json!({"operation":"install","source":base,"modelIds":model_ids}),
                    )
                    .await?;
                }
                for id in runtime_ids {
                    let entry = catalog::entry(&id)?;
                    let lock = locks.path().join(&id);
                    install::install(
                        app,
                        &directory(root),
                        entry,
                        false,
                        Some((
                            &runtimes.join(id),
                            (entry.kind == "engine").then_some(lock.as_path()),
                        )),
                    )
                    .await?;
                }
            }
            Ok(json!({"items":items,"issues":issues,"compatible":ok,"totalBytes":total}))
        }
    }
}

async fn prepare(
    app: &AppHandle,
    root: &Path,
    request: &Value,
    parent: &Path,
    export: bool,
) -> Result<PathBuf> {
    let model_ids = ids(request, "modelIds", 16)?;
    let runtime_ids = ids(request, "runtimeIds", 4)?;
    if model_ids.is_empty() && runtime_ids.is_empty() {
        return Err("invalidConfiguration".into());
    }
    if export
        && (model_ids.len() != 1 || !runtime_ids.is_empty() || !crate::valid_id(&model_ids[0]))
    {
        return Err("unsupportedModel".into());
    }
    let stage = tempfile::Builder::new()
        .prefix(".nola-")
        .tempdir_in(parent)
        .map_err(err)?;
    if !model_ids.is_empty() {
        let mut payload = json!({"operation":"prepare","modelIds":model_ids,"destination":stage.path(),"exportModel":export});
        if !request["modelSource"].is_null() {
            payload["modelSource"] = request["modelSource"].clone();
        }
        models(app, root, payload).await?;
    }
    if export {
        let folder = stage.path().join("models");
        let mut entries = std::fs::read_dir(&folder).map_err(err)?;
        let file = entries
            .next()
            .ok_or("invalidPackage")?
            .map_err(err)?
            .file_name();
        if entries.next().is_some() {
            return Err("invalidPackage".into());
        }
        let out = parent.join(&model_ids[0]);
        if out.try_exists().map_err(err)? {
            return Err("invalidConfiguration".into());
        }
        std::fs::rename(folder.join(&file), stage.path().join(&file)).map_err(err)?;
        std::fs::remove_dir(folder).map_err(err)?;
        std::fs::rename(stage.path(), &out).map_err(err)?;
        return Ok(out.join(file));
    }
    if !runtime_ids.is_empty() {
        let base = stage.path().join("runtimes");
        std::fs::create_dir(&base).map_err(err)?;
        let mut resources = Vec::new();
        for id in &runtime_ids {
            let entry = catalog::entry(id)?;
            let folder = base.join(id);
            std::fs::create_dir(&folder).map_err(err)?;
            install::fetch(app, entry, &folder).await?;
            if entry.kind == "engine" {
                install::torch_wheels(app, entry, &folder, None, None).await?;
            }
            let mut files = Vec::new();
            for file in std::fs::read_dir(&folder).map_err(err)? {
                files.push(install::digest(&file.map_err(err)?.path()).await?);
            }
            let resource = json!({"id":id,"kind":entry.marker_kind(),"files":files});
            let lock = tempfile::tempdir().map_err(err)?;
            validate(
                app,
                entry,
                &folder,
                &resource,
                &lock.path().join("requirements.lock"),
            )
            .await?;
            resources.push(resource);
        }
        let index = json!({"version":1,"platform":format!("{}-cp312",catalog::target()),"resources":resources});
        std::fs::write(base.join("runtime-resources.json"), index.to_string()).map_err(err)?;
    }
    let manifest = json!({"format":"nola-offline","version":1,"platform":catalog::target(),
        "appVersion":env!("CARGO_PKG_VERSION"),"modelIds":model_ids,"runtimeIds":runtime_ids});
    std::fs::write(stage.path().join("manifest.json"), manifest.to_string()).map_err(err)?;
    let target = parent.join(format!(
        "Nola-offline-{}-{}.zip",
        chrono::Utc::now().date_naive(),
        Uuid::new_v4().simple()
    ));
    let archive_dir = tempfile::Builder::new()
        .prefix(".nola-zip-")
        .tempdir_in(parent)
        .map_err(err)?;
    let temp = archive_dir.path().join("package.zip");
    archive(app, "pack", stage.path(), &temp).await?;
    std::fs::rename(temp, &target).map_err(err)?;
    Ok(target)
}

enum Task {
    Install(Source),
    Prepare(Value, PathBuf, bool),
}

fn start(
    app: &AppHandle,
    root: &Path,
    task: Task,
    maintenance: Option<tokio::sync::RwLockReadGuard<'static, ()>>,
) -> Result {
    let data = crate::data::access()?;
    let mut cancel = begin()?;
    let initial = json!({"state":"running","phase":"check","current":0,"total":0});
    state().offline.task = initial.clone();
    let (app, root) = (app.clone(), root.to_owned());
    tauri::async_runtime::spawn(async move {
        let (_data, _maintenance) = (data, maintenance);
        let install = matches!(&task, Task::Install(_));
        let result = tokio::select! {
            _=cancel.changed()=>Err("cancelled".to_string()),
            result=async {
                match task {
                    Task::Install(source)=>inspect(&app,&root,&source,true).await.map(|_| None),
                    Task::Prepare(request,path,export)=>prepare(&app,&root,&request,&path,export).await.map(Some),
                }
            }=>result,
        };
        let result = if install && result.is_ok() {
            engine::restart(&app).await.map(|_| None)
        } else {
            result
        };
        let mut s = state();
        s.cancel = None;
        let task = &mut s.offline.task;
        match result {
            Ok(path) => {
                task["state"] = json!("completed");
                if let Some(out) = path {
                    task["outputPath"] = json!(out);
                }
            }
            Err(message) => {
                task["state"] = json!(if message == "cancelled" {
                    "cancelled"
                } else {
                    "failed"
                });
                task["issue"] = json!(match message.as_str() {
                    "invalidPackage" | "missingFiles" | "unsupportedModel" | "incompatible"
                    | "insufficientSpace" | "checksumMismatch" => message.as_str(),
                    _ => "failed",
                });
                task["reason"] = json!(message);
            }
        }
    });
    Ok(initial)
}

pub(super) async fn handle(app: &AppHandle, root: &Path, channel: &str, args: &[Value]) -> Result {
    let arg = args.first().unwrap_or(&Value::Null);
    match channel {
        "offline:snapshot" => {
            let s = state();
            Ok(if s.offline.task.is_null() {
                idle()
            } else {
                s.offline.task.clone()
            })
        }
        "offline:select-destination" => {
            let Some(path) = selected_path(app, "directory", Some(arg))? else {
                return Ok(Value::Null);
            };
            let token = Uuid::new_v4().to_string();
            state().offline.destination = Some((token.clone(), path.clone()));
            Ok(json!({"token":token,"label":path}))
        }
        "offline:select-model" | "offline:select-bundle" => {
            let bundle = channel == "offline:select-bundle";
            let kind = if bundle {
                "bundle"
            } else {
                arg.as_str()
                    .filter(|k| *k == "file" || *k == "directory")
                    .ok_or("invalidConfiguration")?
            };
            let Some(path) = selected_path(app, kind, if bundle { None } else { args.get(2) })?
            else {
                return Ok(Value::Null);
            };
            let mut cancel = begin()?;
            state().offline.selection = None;
            let result = tokio::select! {
                _=cancel.changed()=>Ok(Value::Null),
                result=async {
                    let src=if bundle {
                        let folder=tempfile::tempdir().map_err(err)?;
                        archive(app,"extract",&path,folder.path()).await?;
                        Source::Bundle(folder)
                    } else {Source::Local(path.clone(),args.get(1).cloned().unwrap_or_default())};
                    let mut preview=inspect(app,root,&src,false).await?;
                    let token=Uuid::new_v4().to_string();
                    preview["token"]=json!(token);
                    if !bundle{preview["sourcePath"]=json!(path);}
                    state().offline.selection=Some((token,src));
                    Ok::<_,String>(preview)
                }=>result,
            };
            let mut s = state();
            s.cancel = None;
            s.offline.task = idle();
            Ok(result.unwrap_or_else(|error|json!({"token":"","items":[],"totalBytes":0,"issues":[match error.as_str(){
                "incompatible"|"missingFiles"|"insufficientSpace"|"checksumMismatch"=>error.as_str(),_=>"invalidPackage"
            }],"compatible":false})))
        }
        "offline:prepare" => {
            let destination = args.get(1).unwrap_or(&Value::Null);
            let export = destination["kind"] == "model";
            let path = if export {
                let (token, path) = state()
                    .offline
                    .destination
                    .take()
                    .ok_or("invalidConfiguration")?;
                if destination["token"] != token {
                    return Err("invalidConfiguration".into());
                }
                path
            } else {
                let Some(path) = selected_path(app, "directory", None)? else {
                    return Ok(Value::Null);
                };
                path
            };
            start(app, root, Task::Prepare(arg.clone(), path, export), None)
        }
        "offline:install" => {
            let maintenance = crate::realtime::reserve_maintenance().ok_or_else(|| {
                if crate::meeting::active() {
                    "FEATURE_CONFLICT:meeting"
                } else {
                    "sessionAlreadyRunning"
                }
            })?;
            let mut runtime = state();
            if runtime.cancel.is_some() {
                return Err("busy".into());
            }
            if !runtime.offline.selection.as_ref().is_some_and(|(token, _)| *arg == *token) {
                return Err("invalidPackage".into());
            }
            let (_, src) = runtime.offline.selection.take().ok_or("invalidPackage")?;
            drop(runtime);
            start(app, root, Task::Install(src), Some(maintenance))
        }
        "offline:open-output" => {
            let out = state().offline.task["outputPath"]
                .as_str()
                .map(PathBuf::from)
                .ok_or("invalidConfiguration")?;
            let path = if out.extension().is_some_and(|s| s == "zip") {
                out.parent().ok_or("invalidConfiguration")?
            } else {
                &out
            };
            app.opener()
                .open_path(path.to_string_lossy().into_owned(), None::<String>)
                .map_err(err)?;
            Ok(Value::Null)
        }
        _ => Err("invalidConfiguration".into()),
    }
}
