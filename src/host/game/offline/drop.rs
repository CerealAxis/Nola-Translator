use super::{open_selection, AppHandle, Mutex, PathBuf, Reply, Uuid, Value};
use serde_json::json;
use std::time::{Duration, Instant};
use tauri::WebviewWindow;
use webview2_com::{
    take_pwstr,
    Microsoft::Web::WebView2::Win32::{
        ICoreWebView2File, ICoreWebView2FileSystemHandle, ICoreWebView2WebMessageReceivedEventArgs,
        ICoreWebView2WebMessageReceivedEventArgs2,
    },
    WebMessageReceivedEventHandler,
};
use windows::core::{Interface, HSTRING, PCWSTR, PWSTR};

static PENDING: Mutex<Option<(Uuid, PathBuf, Instant)>> = Mutex::new(None);

fn dropped_path(
    args: &ICoreWebView2WebMessageReceivedEventArgs,
) -> windows::core::Result<Option<PathBuf>> {
    unsafe {
        let objects = args
            .cast::<ICoreWebView2WebMessageReceivedEventArgs2>()?
            .AdditionalObjects()?;
        let mut count = 0;
        objects.Count(&mut count)?;
        if count != 1 {
            return Ok(None);
        }
        let object = objects.GetValueAtIndex(0)?;
        let mut value = PWSTR::null();
        if let Ok(file) = object.cast::<ICoreWebView2File>() {
            file.Path(&mut value)?;
        } else {
            object
                .cast::<ICoreWebView2FileSystemHandle>()?
                .Path(&mut value)?;
        }
        let path = PathBuf::from(take_pwstr(value));
        Ok(path.is_absolute().then_some(path))
    }
}

pub(crate) fn register_drop(window: &WebviewWindow) -> tauri::Result<()> {
    window.with_webview(move |webview| {
        let handler = WebMessageReceivedEventHandler::create(Box::new(|sender, args| {
            let (Some(sender), Some(args)) = (sender, args) else {
                return Ok(());
            };
            let mut message = PWSTR::null();
            if unsafe { args.TryGetWebMessageAsString(&mut message) }.is_err() {
                return Ok(());
            }
            let Some(token) = take_pwstr(message)
                .strip_prefix("nola-game-drop:")
                .and_then(|value| Uuid::parse_str(value).ok())
            else {
                return Ok(());
            };
            let mut source = PWSTR::null();
            unsafe { args.Source(&mut source)? };
            let Ok(source) = tauri::Url::parse(&take_pwstr(source)) else {
                return Ok(());
            };
            if !crate::windows::local_webview_url(&source)
                || source
                    .fragment()
                    .is_some_and(|route| route != "/game-translation/offline")
            {
                return Ok(());
            }
            let accepted = dropped_path(&args).ok().flatten().is_some_and(|path| {
                PENDING
                    .lock()
                    .map(|mut pending| {
                        *pending = Some((token, path, Instant::now()));
                    })
                    .is_ok()
            });
            let reply = HSTRING::from(
                json!({
                    "kind": "nola-game-drop-ready", "token": token, "accepted": accepted
                })
                .to_string(),
            );
            unsafe { sender.PostWebMessageAsJson(PCWSTR(reply.as_ptr())) }
        }));
        let mut event_token = 0;
        let result = unsafe {
            webview
                .controller()
                .CoreWebView2()
                .and_then(|view| view.add_WebMessageReceived(&handler, &mut event_token))
        };
        if let Err(error) = result {
            eprintln!("Could not attach offline game drop listener: {error}");
        }
    })
}

pub(super) fn open(app: &AppHandle, arg: &Value) -> Reply {
    let token = arg["token"]
        .as_str()
        .and_then(|value| Uuid::parse_str(value).ok())
        .ok_or("invalidGamePath")?;
    let path = {
        let mut pending = PENDING.lock().map_err(super::err)?;
        if !pending
            .as_ref()
            .is_some_and(|(id, _, added)| *id == token && added.elapsed() < Duration::from_secs(15))
        {
            return Err("invalidGamePath".into());
        }
        pending.take().ok_or("invalidGamePath")?.1
    };
    open_selection(app, path)
}
