mod sandbox;

use crate::Reply;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::HashMap, time::Instant};
use std::{
    fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;
use tokio::sync::oneshot;
use uuid::Uuid;

#[derive(Default)]
struct State {
    file: Mutex<()>,
    activity: Mutex<Vec<Value>>,
    approvals: Mutex<HashMap<String, Approval>>,
    running: Mutex<HashMap<String, oneshot::Sender<()>>>,
}

struct Approval {
    request: Value,
    at: Instant,
    approved: bool,
}

#[derive(Deserialize, Serialize, Clone)]
struct Project {
    id: String,
    name: String,
    path: PathBuf,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
struct Workspace {
    projects: Vec<Project>,
    selected: Option<String>,
    disabled_skills: Vec<PathBuf>,
    subagents: Vec<Value>,
}

fn message(error: impl std::fmt::Display) -> String {
    error.to_string()
}
fn text(input: &Value) -> Result<&str, String> {
    input.as_str().ok_or_else(|| "invalidArgument".into())
}

fn display_path(path: &Path) -> PathBuf {
    #[cfg(windows)]
    if let Some(s) = path.to_str().and_then(|s| s.strip_prefix(r"\\?\")) {
        if let Some(rest) = s.strip_prefix(r"UNC\") {
            return PathBuf::from(format!(r"\\{rest}"));
        }
        return PathBuf::from(s);
    }
    path.to_owned()
}

impl Project {
    fn resolve(&self, path: &Path) -> Result<PathBuf, String> {
        let root = self.path.canonicalize().map_err(message)?;
        let candidate = self.path.join(path).canonicalize().map_err(message)?;
        if !candidate.starts_with(&root) {
            return Err("File outside selected project".into());
        }
        Ok(candidate)
    }

    fn read(&self, path: &Path, limit: u64) -> Result<Vec<u8>, String> {
        let resolved = self.resolve(path)?;
        if !resolved.is_file() {
            return Err("invalidFile".into());
        }
        let mut bytes = Vec::new();
        fs::File::open(resolved)
            .map_err(message)?
            .take(limit + 1)
            .read_to_end(&mut bytes)
            .map_err(message)?;
        if bytes.len() as u64 > limit {
            return Err("File too large".into());
        }
        Ok(bytes)
    }

    fn files(&self, path: &Path) -> Reply {
        let entries = fs::read_dir(self.resolve(path)?).map_err(message)?;
        let mut rows = entries.collect::<Result<Vec<_>, _>>().map_err(message)?;
        rows.sort_by_cached_key(|entry| entry.file_name().to_string_lossy().to_lowercase());
        Ok(Value::Array(
            rows.into_iter()
                .take(200)
                .map(|entry| {
                    let ty = entry.file_type().ok();
                    let kind = match ty {
                        Some(t) if t.is_dir() => "directory",
                        Some(t) if t.is_symlink() => "link",
                        _ => "file",
                    };
                    json!({"name":entry.file_name().to_string_lossy(),"kind":kind})
                })
                .collect(),
        ))
    }
}

impl Workspace {
    fn load(root: &Path) -> Result<Self, String> {
        match fs::File::open(root.join("local-call/workspace.json")) {
            Ok(file) => serde_json::from_reader(io::BufReader::new(file)).map_err(message),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(Self::default()),
            Err(error) => Err(message(error)),
        }
    }
    fn save(&self, root: &Path) -> Result<(), String> {
        let dir = root.join("local-call");
        fs::create_dir_all(&dir).map_err(message)?;
        let mut temp = tempfile::NamedTempFile::new_in(&dir).map_err(message)?;
        serde_json::to_writer(&mut temp, self).map_err(message)?;
        temp.flush().map_err(message)?;
        temp.as_file().sync_all().map_err(message)?;
        temp.persist(dir.join("workspace.json")).map_err(message)?;
        Ok(())
    }

    fn project(&self) -> Option<&Project> {
        self.projects
            .iter()
            .find(|p| Some(&p.id) == self.selected.as_ref())
    }

    fn skills(&self) -> Vec<Value> {
        let Some(project) = self.project() else {
            return vec![];
        };
        let mut result = vec![];
        for folder in [".agents/skills", ".claude/skills"] {
            let Ok(dir) = project.resolve(Path::new(folder)) else {
                continue;
            };
            let Ok(entries) = fs::read_dir(dir) else {
                continue;
            };
            for entry in entries.flatten() {
                if !entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                    continue;
                }
                let path = display_path(&entry.path().join("SKILL.md"));
                let Ok(content) = project.read(&path, 64000) else {
                    continue;
                };
                let source = String::from_utf8_lossy(&content);
                let field = |key: &str| {
                    source
                        .lines()
                        .find_map(|line| line.strip_prefix(key))
                        .map(|s| s.trim().trim_matches(['"', '\'']).to_string())
                };
                result.push(json!({
                    "name":field("name:").unwrap_or_else(||entry.file_name().to_string_lossy().into_owned()),
                    "description":field("description:").unwrap_or_default(),
                    "enabled":!self.disabled_skills.contains(&path),
                    "path":path,
                }));
            }
        }
        result.sort_by(|a, b| a["path"].as_str().cmp(&b["path"].as_str()));
        result
    }

    fn update(&mut self, action: &Value, folder: Option<PathBuf>) -> Result<(), String> {
        match text(&action["action"])? {
            "addProject" => {
                if let Some(dir) = folder {
                    let path = display_path(&dir.canonicalize().map_err(message)?);
                    if !path.is_dir() {
                        return Err("invalidDirectory".into());
                    }
                    let id = if let Some(project) = self.projects.iter().find(|p| p.path == path) {
                        project.id.clone()
                    } else {
                        let id = Uuid::new_v4().to_string();
                        let name = path
                            .file_name()
                            .unwrap_or(path.as_os_str())
                            .to_string_lossy()
                            .into_owned();
                        self.projects.push(Project {
                            id: id.clone(),
                            name,
                            path,
                        });
                        id
                    };
                    self.selected = Some(id);
                }
            }
            "selectProject" => {
                let id = action["id"].as_str();
                if let Some(id) = id {
                    if !self.projects.iter().any(|p| p.id == id) {
                        return Err("Unknown project".into());
                    }
                }
                self.selected = id.map(str::to_owned);
            }
            "skill" => {
                let path = Path::new(text(&action["path"])?);
                if !self
                    .skills()
                    .iter()
                    .any(|skill| skill["path"] == action["path"])
                {
                    return Err("Unknown skill".into());
                }
                self.disabled_skills.retain(|p| p != path);
                if !action["enabled"].as_bool().ok_or("invalidArgument")? {
                    self.disabled_skills.push(path.to_owned());
                }
            }
            "subagent" => {
                let agent = &action["agent"];
                Uuid::parse_str(text(&agent["id"])?).map_err(message)?;
                if !agent["enabled"].is_boolean()
                    || !(1..=80).contains(&text(&agent["name"])?.chars().count())
                    || !(1..=16000).contains(&text(&agent["instructions"])?.chars().count())
                {
                    return Err("invalidArgument".into());
                }
                self.subagents.retain(|item| item["id"] != agent["id"]);
                if self.subagents.len() >= 12 {
                    return Err("Too many subagents".into());
                }
                self.subagents.push(agent.clone());
            }
            "removeSubagent" => self.subagents.retain(|item| item["id"] != action["id"]),
            _ => return Err("invalidWorkspaceAction".into()),
        }
        Ok(())
    }
}

fn state(app: &AppHandle) -> tauri::State<'_, State> {
    app.manage(State::default());
    app.state::<State>()
}

pub fn record(app: &AppHandle, mut item: Value) {
    let state = state(app);
    let Ok(mut activity) = state.activity.lock() else {
        return;
    };
    if let Some(i) = activity.iter().position(|prev| prev["id"] == item["id"]) {
        item["at"] = activity.remove(i)["at"].take();
    }
    activity.push(item);
    if activity.len() > 80 {
        activity.remove(0);
    }
}

fn approval(app: &AppHandle, root: &Path, args: &[Value]) -> Reply {
    let key = text(args.first().ok_or("invalidApproval")?)?;
    let request = args.get(1).ok_or("invalidApproval")?;
    let workspace = Workspace::load(root)?;
    let project = workspace.project().ok_or("Selected project changed")?;
    if key.is_empty()
        || request["projectId"] != project.id
        || request["toolName"] != "terminal"
        || text(&request["toolCallId"])?.is_empty()
        || text(&request["modelId"])?.is_empty()
        || !(1..=16000).contains(&text(&request["input"]["command"])?.chars().count())
    {
        return Err("invalidApproval".into());
    }
    let state = state(app);
    let mut approvals = state.approvals.lock().map_err(message)?;
    approvals.retain(|_, a| a.at.elapsed().as_secs() < 600);
    if let Some(decision) = args.get(2) {
        let mut entry = approvals.remove(key).ok_or("invalidApproval")?;
        if entry.request != *request || entry.approved {
            return Err("invalidApproval".into());
        }
        if decision == true {
            let token = Uuid::new_v4().to_string();
            entry.approved = true;
            approvals.insert(token.clone(), entry);
            return Ok(json!(token));
        }
    } else {
        if approvals.contains_key(key) {
            return Err("invalidApproval".into());
        }
        if approvals.len() >= 64 {
            let oldest = approvals
                .iter()
                .min_by_key(|(_, entry)| entry.at)
                .map(|(key, _)| key.clone());
            if let Some(id) = oldest {
                approvals.remove(&id);
            }
        }
        approvals.insert(
            key.to_owned(),
            Approval {
                request: request.clone(),
                at: Instant::now(),
                approved: false,
            },
        );
    }
    Ok(Value::Null)
}

pub async fn handle(app: &AppHandle, root: &Path, channel: &str, args: &[Value]) -> Reply {
    let action = args.first().ok_or("invalidArgument")?;
    match channel {
        "workbench:approval" => return approval(app, root, args),
        "workbench:tool" => {
            return tool(
                app,
                root,
                text(&action["projectId"])?,
                text(&action["name"])?,
                &action["input"],
            )
            .await
        }
        "workbench:cancel" => {
            if let Some(tx) = state(app)
                .running
                .lock()
                .map_err(message)?
                .remove(text(action)?)
            {
                let _ = tx.send(());
            }
            return Ok(Value::Null);
        }
        "workbench:activity" if action["kind"] == "subagent" => {
            record(app, action.clone());
            return Ok(Value::Null);
        }
        "app:agent-workspace" => {}
        _ => return Err("invalidWorkspaceAction".into()),
    }
    let folder = if action["action"] == "addProject" {
        app.dialog()
            .file()
            .blocking_pick_folder()
            .map(|f| f.into_path())
            .transpose()
            .map_err(message)?
    } else {
        None
    };
    let state = state(app);
    let workspace = {
        let _guard = state.file.lock().map_err(message)?;
        let mut workspace = Workspace::load(root)?;
        if action["action"] != "snapshot" {
            workspace.update(action, folder)?;
            workspace.save(root)?;
        }
        workspace
    };
    let sandbox = sandbox::status().await;
    let activity = state.activity.lock().map_err(message)?;
    Ok(json!({
        "projects":workspace.projects,"selectedProject":workspace.selected,"skills":workspace.skills(),
        "subagents":workspace.subagents,"sandbox":sandbox,"activity":*activity,
    }))
}

async fn tool(app: &AppHandle, root: &Path, project_id: &str, name: &str, input: &Value) -> Reply {
    let workspace = Workspace::load(root)?;
    let project = workspace
        .project()
        .filter(|p| p.id == project_id)
        .ok_or("Selected project changed")?;
    match name {
        "list_project_files" => project.files(Path::new(text(&input["path"])?)),
        "read_project_file" | "read_skill" => {
            let path = if name == "read_skill" {
                let skill = workspace
                    .skills()
                    .into_iter()
                    .find(|s| s["enabled"] == true && s["name"] == input["name"])
                    .ok_or("Unknown or disabled skill")?;
                PathBuf::from(text(&skill["path"])?)
            } else {
                PathBuf::from(text(&input["path"])?)
            };
            let bytes = project.read(&path, 64000)?;
            Ok(Value::String(String::from_utf8_lossy(&bytes).into_owned()))
        }
        "read_audio" => {
            let bytes = project.read(Path::new(text(&input["path"])?), 12 * 1024 * 1024)?;
            Ok(Value::String(format!(
                "data:audio/wav;base64,{}",
                STANDARD.encode(bytes)
            )))
        }
        "terminal" => {
            let command = text(&input["command"])?;
            if command.trim().is_empty() || command.chars().count() > 16000 {
                return Err("invalidArgument".into());
            }
            let token = text(&input["token"])?;
            let state = state(app);
            let entry = state
                .approvals
                .lock()
                .map_err(message)?
                .remove(token)
                .ok_or("invalidApproval")?;
            if !entry.approved
                || entry.at.elapsed().as_secs() >= 600
                || entry.request["projectId"] != project_id
                || entry.request["modelId"] != input["modelId"]
                || entry.request["toolCallId"] != input["toolCallId"]
                || entry.request["input"]["command"] != command
            {
                return Err("invalidApproval".into());
            }
            let (tx, rx) = oneshot::channel();
            state
                .running
                .lock()
                .map_err(message)?
                .insert(token.to_owned(), tx);
            let mut item = json!({"id":Uuid::new_v4().to_string(),"kind":"terminal","name":project.name,
                "input":command,"status":"running","at":chrono::Utc::now().timestamp_millis()});
            record(app, item.clone());
            let result = tokio::select! {
                value = sandbox::run(&project.path, command) => value,
                _ = rx => Err("Command cancelled".to_owned())
            };
            state.running.lock().map_err(message)?.remove(token);
            match &result {
                Ok(value) => {
                    item["status"] = json!(if value["exitCode"] == 0 {
                        "complete"
                    } else {
                        "failed"
                    });
                    item["output"] = value["output"].clone();
                }
                Err(err) => {
                    item["status"] = json!("failed");
                    item["output"] = json!(err.chars().take(2000).collect::<String>());
                }
            }
            record(app, item);
            result
        }
        _ => Err("invalidWorkspaceTool".into()),
    }
}
