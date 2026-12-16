use crate::Reply;
use serde_json::Value;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

const STORAGE_KEYS: &str = include_str!("migration/keys.json");

#[cfg(not(windows))]
mod unix;

fn profile(app: &AppHandle) -> Result<PathBuf, String> {
    if cfg!(debug_assertions) {
        return Ok(app.state::<crate::Desktop>().root.join("legacy-profile"));
    }
    Ok(app
        .path()
        .config_dir()
        .map_err(|e| e.to_string())?
        .join("Nola Translator"))
}

pub async fn handle(app: &AppHandle, channel: &str, args: &[Value]) -> Reply {
    #[cfg(windows)]
    return windows::handle(app, channel, args).await;
    #[cfg(not(windows))]
    {
        let path = profile(app)?;
        let command = channel.to_owned();
        let arguments = args.to_owned();
        tokio::task::spawn_blocking(move || unix::handle(&path, &command, &arguments))
            .await
            .map_err(|e| e.to_string())?
    }
}

#[cfg(windows)]
mod windows {
    use super::*;
    use std::{fs, io, os::windows::fs::MetadataExt, path::Path, time::Duration};
    use tauri::{WebviewUrl, WebviewWindow, WebviewWindowBuilder};
    use tempfile::TempDir;
    use tokio::{
        sync::{mpsc, Mutex},
        time::{sleep, timeout},
    };

    struct Reader {
        window: WebviewWindow,
        directory: TempDir,
    }

    static READER: Mutex<Option<Reader>> = Mutex::const_new(None);

    fn check(path: &Path) -> io::Result<fs::Metadata> {
        let meta = fs::symlink_metadata(path)?;
        if meta.file_attributes() & 0x400 != 0 {
            return Err(io::Error::other("Unexpected link in legacy data"));
        }
        Ok(meta)
    }

    fn copy_tree(from: &Path, to: &Path) -> io::Result<()> {
        check(from)?;
        fs::create_dir_all(to)?;
        for entry in fs::read_dir(from)? {
            let entry = entry?;
            let target = to.join(entry.file_name());
            let metadata = check(&entry.path())?;
            if metadata.is_dir() {
                copy_tree(&entry.path(), &target)?;
            } else if metadata.is_file() && entry.file_name() != "LOCK" {
                fs::copy(entry.path(), target)?;
            }
        }
        Ok(())
    }

    // Use WebView2 to decode Chromium File objects. Open a disposable copy
    // at the original file:// origin, never the user's live profile.
    fn snapshot(path: &Path) -> io::Result<Option<TempDir>> {
        if !path.try_exists()? {
            return Ok(None);
        }
        check(path)?;
        let directory = tempfile::Builder::new().prefix("nola-upgrade-").tempdir()?;
        let dest = directory.path().join("EBWebView/Default");
        for store in [
            "Local Storage/leveldb",
            "IndexedDB/file__0.indexeddb.leveldb",
            "IndexedDB/file__0.indexeddb.blob",
        ] {
            let source = path.join(store);
            if source.try_exists()? {
                check(source.parent().unwrap())?;
                copy_tree(&source, &dest.join(store))?;
            }
        }
        if !dest.exists() {
            return Ok(None);
        }
        fs::write(
            directory.path().join("reader.html"),
            include_str!("migration/reader.html").replace("__NOLA_STORAGE_KEYS__", STORAGE_KEYS),
        )?;
        Ok(Some(directory))
    }

    async fn read(window: &WebviewWindow, expression: &str) -> Reply {
        let poll = async {
            loop {
                let (tx, mut rx) = mpsc::channel(1);
                window
                    .eval_with_callback(expression, move |s| {
                        let _ = tx.try_send(s);
                    })
                    .map_err(|e| e.to_string())?;
                let raw = rx.recv().await.ok_or("Migration reader closed")?;
                let value: Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
                if !value.is_null() {
                    return Ok(value);
                }
                sleep(Duration::from_millis(35)).await;
            }
        };
        timeout(Duration::from_secs(12), poll)
            .await
            .map_err(|_| "Migration reader timed out")?
    }

    fn close(reader: Reader) {
        let _ = reader.window.destroy();
        tokio::task::spawn_blocking(move || {
            // WebView2 keeps the profile locked for a short time after destroy.
            for _ in 0..30 {
                if fs::remove_dir_all(reader.directory.path()).is_ok() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(200));
            }
        });
    }

    pub async fn handle(app: &AppHandle, channel: &str, args: &[Value]) -> Reply {
        let mut active = READER.lock().await;
        match channel {
            "migration:open" => {
                if let Some(previous) = active.take() {
                    close(previous)
                }
                let path = profile(app)?;
                let Some(directory) = tokio::task::spawn_blocking(move || snapshot(&path))
                    .await
                    .map_err(|e| e.to_string())?
                    .map_err(|e| e.to_string())?
                else {
                    return Ok(Value::Null);
                };
                let url = url::Url::from_file_path(directory.path().join("reader.html"))
                    .map_err(|_| "Invalid reader path")?;
                let window = WebviewWindowBuilder::new(
                    app,
                    "migration-reader",
                    WebviewUrl::External(url.clone()),
                )
                .on_navigation(move |next| next == &url)
                .data_directory(directory.path().to_owned())
                .visible(false)
                .focused(false)
                .skip_taskbar(true)
                .build()
                .map_err(|e| e.to_string())?;
                *active = Some(Reader {
                    window: window.clone(),
                    directory,
                });
                read(&window, "window.snapshot").await
            }
            "migration:chunk" => {
                let reader = active.as_ref().ok_or("Migration reader missing")?;
                let index = args
                    .first()
                    .and_then(Value::as_u64)
                    .ok_or("Missing document")?;
                let offset = args
                    .get(1)
                    .and_then(Value::as_u64)
                    .ok_or("Missing offset")?;
                reader
                    .window
                    .eval(format!("window.readChunk({index},{offset})"))
                    .map_err(|e| e.to_string())?;
                read(&reader.window, "window.chunk").await
            }
            "migration:close" => {
                if let Some(reader) = active.take() {
                    close(reader)
                }
                Ok(Value::Null)
            }
            _ => Err("Invalid migration command".into()),
        }
    }
}
