mod clipboard;
mod gestures;
mod selection;

pub(super) use gestures::{poll_gesture, Gesture};

use super::{Context, ACTIVE};
use std::{
    mem::size_of,
    path::Path,
    thread::sleep,
    time::{Duration, Instant},
};
use windows::{
    core::PWSTR,
    Win32::{
        Foundation::{CloseHandle, HWND, LPARAM, WPARAM},
        System::Threading::{
            OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
            PROCESS_QUERY_LIMITED_INFORMATION,
        },
        UI::{
            Input::KeyboardAndMouse::{
                GetAsyncKeyState, IsWindowEnabled, VK_CONTROL, VK_LBUTTON, VK_LWIN, VK_MENU,
                VK_RWIN, VK_SHIFT, VK_V,
            },
            WindowsAndMessaging::{
                GetClassNameW, GetForegroundWindow, GetGUIThreadInfo, GetWindowLongW,
                GetWindowThreadProcessId, SendMessageTimeoutW, ES_PASSWORD, ES_READONLY,
                GUITHREADINFO, GWL_STYLE, SMTO_ABORTIFHUNG, SMTO_BLOCK, WM_GETTEXTLENGTH, WM_PASTE,
            },
        },
    },
};

const INVALID_TARGET: &str = "assistantTargetChanged";
const NOT_WRITABLE: &str = "assistantNotWritable";

#[derive(PartialEq)]
struct Focus {
    window: usize,
    control: usize,
    pid: u32,
    thread: u32,
}

impl Focus {
    fn current() -> Result<Self, String> {
        let mut pid = 0;
        let mut info = GUITHREADINFO {
            cbSize: size_of::<GUITHREADINFO>() as u32,
            ..Default::default()
        };
        unsafe {
            let window = GetForegroundWindow();
            let thread = GetWindowThreadProcessId(window, Some(&mut pid));
            if thread == 0 || pid == 0 || pid == std::process::id() {
                return Err(INVALID_TARGET.into());
            }
            GetGUIThreadInfo(thread, &mut info).map_err(|_| INVALID_TARGET)?;
            if info.hwndActive != window {
                return Err(INVALID_TARGET.into());
            }
            Ok(Self {
                window: window.0 as usize,
                control: info.hwndFocus.0 as usize,
                pid,
                thread,
            })
        }
    }

    fn hwnd(&self) -> HWND {
        HWND(self.control as _)
    }

    fn process(&self) -> String {
        let mut path = [0u16; 1024];
        let mut len = path.len() as u32;
        unsafe {
            let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, self.pid)
            else {
                return String::new();
            };
            let result = QueryFullProcessImageNameW(
                process,
                PROCESS_NAME_WIN32,
                PWSTR(path.as_mut_ptr()),
                &mut len,
            );
            let _ = CloseHandle(process);
            if result.is_err() {
                return String::new();
            }
        }
        Path::new(&String::from_utf16_lossy(&path[..len as usize]))
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned()
    }

    fn edit_style(&self) -> Option<i32> {
        let mut name = [0u16; 128];
        let len = unsafe { GetClassNameW(self.hwnd(), &mut name) };
        let class = String::from_utf16_lossy(&name[..len as usize]).to_ascii_lowercase();
        (class == "edit" || class.starts_with("richedit"))
            .then(|| unsafe { GetWindowLongW(self.hwnd(), GWL_STYLE) })
    }

    fn send(&self, message: u32) -> Option<usize> {
        let mut result = 0;
        let sent = unsafe {
            SendMessageTimeoutW(
                self.hwnd(),
                message,
                WPARAM(0),
                LPARAM(0),
                SMTO_ABORTIFHUNG | SMTO_BLOCK,
                200,
                Some(&mut result),
            )
        };
        (sent.0 != 0).then_some(result)
    }

    fn native_position(&self) -> Option<(usize, usize, usize)> {
        // EM_GETSEL's packed result overflows at 65535. Leave those ranges to UIA.
        const EM_GETSEL: u32 = 0x00b0;
        let position = self.send(EM_GETSEL)?;
        let length = self.send(WM_GETTEXTLENGTH)?;
        let start = position & 0xffff;
        let end = (position >> 16) & 0xffff;
        (position as u32 != u32::MAX && start <= end && end <= length)
            .then_some((start, end, length))
    }
}

#[derive(PartialEq)]
enum Anchor {
    Native(usize, usize, usize),
    Automation(i32, i32),
}

pub(super) struct Target {
    pub(super) context: Context,
    focus: Focus,
    automation_id: Option<Vec<i32>>,
    anchor: Option<Anchor>,
}

pub(super) fn same_focus(left: &Target, right: &Target) -> bool {
    left.focus == right.focus
        && left.automation_id == right.automation_id
        && left.anchor == right.anchor
}

pub(super) fn identified(target: &Target) -> bool {
    target.focus.control != 0
        && (target.automation_id.is_some() || matches!(target.anchor, Some(Anchor::Native(..))))
}

pub(super) fn capture(read_selection: bool) -> Result<Target, String> {
    let focus = Focus::current()?;
    let process = focus.process();
    let app = Path::new(&process)
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned();
    let mut context = Context {
        process,
        app,
        window: (focus.window as u32).to_string(),
        ..Default::default()
    };
    let mut anchor = None;
    let mut automation_id = None;
    if let Some(style) = focus.edit_style() {
        const EM_GETPASSWORDCHAR: u32 = 0x00d2;
        context.sensitive = style & ES_PASSWORD != 0 || focus.send(EM_GETPASSWORDCHAR) != Some(0);
        if !context.sensitive {
            context.editable = Some(
                style & ES_READONLY == 0 && unsafe { IsWindowEnabled(focus.hwnd()).as_bool() },
            );
            if let Some((start, end, length)) = focus.native_position() {
                anchor = Some(Anchor::Native(start, end, length));
                context.truncated = start != end;
            }
        }
    }
    if !context.sensitive && (anchor.is_none() || (context.truncated && read_selection)) {
        let mut focused_id = None;
        let automation = selection::inspect(&focus, &mut context, read_selection, &mut focused_id);
        if anchor.is_none() {
            automation_id = focused_id;
            if automation_id.is_some() {
                anchor = automation;
            }
        } else if let Some(Anchor::Native(start, end, length)) = anchor {
            if focus.native_position() != Some((start, end, length)) {
                return Err(INVALID_TARGET.into());
            }
        }
    }
    if focus != Focus::current()? {
        return Err(INVALID_TARGET.into());
    }
    Ok(Target {
        context,
        focus,
        automation_id,
        anchor,
    })
}

fn modifiers_down() -> bool {
    [
        VK_SHIFT, VK_CONTROL, VK_MENU, VK_LWIN, VK_RWIN, VK_V, VK_LBUTTON,
    ]
    .iter()
    .any(|key| unsafe { GetAsyncKeyState(key.0 as i32) < 0 })
}

impl Target {
    fn verify(&self) -> Result<(), String> {
        if Focus::current()? != self.focus {
            return Err(INVALID_TARGET.into());
        }
        let current = capture(self.context.selected.is_some())?;
        if current.context.sensitive
            || current.context.truncated
            || current.context.editable != Some(true)
            || current.context.selected != self.context.selected
            || !same_focus(self, &current)
        {
            return Err(INVALID_TARGET.into());
        }
        Ok(())
    }

    fn paste_observed(&self, after: &Target) -> bool {
        if after.focus != self.focus
            || after.automation_id != self.automation_id
            || after.context.truncated
            || after.context.sensitive
        {
            return false;
        }
        match (&self.anchor, &after.anchor) {
            (Some(Anchor::Native(start, _, _)), Some(Anchor::Native(next, end, _))) => {
                next == end && next > start
            }
            (Some(Anchor::Automation(offset, _)), Some(Anchor::Automation(next, end))) => {
                // UIA measures backwards from the insertion point to the start of the document.
                next == end && next < offset
            }
            _ => false,
        }
    }
}

pub(super) fn deliver(target: &Target, text: &str, id: &str) -> Result<(), String> {
    if target.anchor.is_none()
        || target.context.sensitive
        || target.context.truncated
        || target.context.editable != Some(true)
        || text.trim().is_empty()
        || text.contains('\0')
    {
        return Err(NOT_WRITABLE.into());
    }
    let start = Instant::now();
    while modifiers_down() {
        if start.elapsed() >= Duration::from_millis(500) {
            return Err(NOT_WRITABLE.into());
        }
        sleep(Duration::from_millis(10));
    }
    if target.focus != Focus::current()? {
        return Err(INVALID_TARGET.into());
    }
    clipboard::paste(target, text, id)
}
