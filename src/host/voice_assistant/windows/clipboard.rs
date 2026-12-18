use super::{
    capture, modifiers_down, sleep, Anchor, Duration, Focus, Instant, Target, ACTIVE,
    INVALID_TARGET, NOT_WRITABLE, WM_PASTE,
};
use std::{mem::size_of, sync::Mutex};
use windows::{
    core::w,
    Win32::{
        Foundation::{
            GetLastError, GlobalFree, SetLastError, ERROR_SUCCESS, HANDLE, HGLOBAL, HWND,
        },
        Graphics::Gdi::{DeleteObject, HGDIOBJ},
        System::{
            DataExchange::{
                CloseClipboard, EmptyClipboard, EnumClipboardFormats, GetClipboardData,
                GetClipboardOwner, GetClipboardSequenceNumber, OpenClipboard,
                RegisterClipboardFormatW, SetClipboardData,
            },
            Memory::{
                GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE, GMEM_ZEROINIT,
            },
            Ole::{
                OleDuplicateData, CF_BITMAP, CF_DIB, CF_DIBV5, CF_HDROP, CF_LOCALE, CF_OEMTEXT,
                CF_PALETTE, CF_TEXT, CF_UNICODETEXT, CLIPBOARD_FORMAT,
            },
        },
        UI::{
            Input::KeyboardAndMouse::{
                SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP,
                VIRTUAL_KEY, VK_CONTROL, VK_V,
            },
            WindowsAndMessaging::{CreateWindowExW, DestroyWindow, HWND_MESSAGE},
        },
    },
};

const BUSY: &str = "assistantClipboardBusy";
const UNSUPPORTED: &str = "assistantClipboardUnsupported";
const RESTORE_FAILED: &str = "assistantClipboardRestoreFailed";

struct Owner(HWND);

impl Drop for Owner {
    fn drop(&mut self) {
        unsafe {
            let _ = DestroyWindow(self.0);
        }
    }
}

struct Lock;

impl Lock {
    fn acquire(owner: &Owner, timeout: Duration) -> Result<Self, String> {
        let start = Instant::now();
        while unsafe { OpenClipboard(Some(owner.0)).is_err() } {
            if start.elapsed() >= timeout {
                return Err(BUSY.into());
            }
            sleep(Duration::from_millis(10));
        }
        Ok(Self)
    }
}

impl Drop for Lock {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseClipboard();
        }
    }
}

struct Block {
    format: u32,
    handle: HANDLE,
}

impl Drop for Block {
    fn drop(&mut self) {
        unsafe {
            if is_gdi(self.format) {
                let _ = DeleteObject(HGDIOBJ(self.handle.0));
            } else {
                let _ = GlobalFree(Some(HGLOBAL(self.handle.0)));
            }
        }
    }
}

impl Block {
    unsafe fn new(format: u32, src: *const u8, size: usize) -> Result<Self, String> {
        let memory = GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, size).map_err(|_| BUSY)?;
        let block = Self {
            format,
            handle: HANDLE(memory.0),
        };
        let dest = GlobalLock(memory);
        if dest.is_null() {
            return Err(BUSY.into());
        }
        std::ptr::copy_nonoverlapping(src, dest.cast(), size);
        let _ = GlobalUnlock(memory);
        Ok(block)
    }

    unsafe fn publish(self) -> Result<(), String> {
        SetClipboardData(self.format, Some(self.handle)).map_err(|_| BUSY)?;
        std::mem::forget(self); // Windows owns the block after a successful SetClipboardData.
        Ok(())
    }
}

fn is_gdi(format: u32) -> bool {
    format == u32::from(CF_BITMAP.0) || format == u32::from(CF_PALETTE.0)
}

// Registered formats are HGLOBALs. Reject unsupported private handles before clearing anything.
unsafe fn snapshot(_lock: &Lock) -> Result<Vec<Block>, String> {
    let mut backup = Vec::new();
    let mut format = 0;
    let mut remaining = 64 * 1024 * 1024_usize;
    loop {
        SetLastError(ERROR_SUCCESS);
        format = EnumClipboardFormats(format);
        if format == 0 {
            return if GetLastError() == ERROR_SUCCESS {
                Ok(backup)
            } else {
                Err(BUSY.into())
            };
        }
        let standard = [
            CF_TEXT,
            CF_UNICODETEXT,
            CF_OEMTEXT,
            CF_LOCALE,
            CF_DIB,
            CF_DIBV5,
            CF_HDROP,
        ]
        .iter()
        .any(|kind| u32::from(kind.0) == format);
        if !standard && !is_gdi(format) && !(0xc000..=0xffff).contains(&format) {
            return Err(UNSUPPORTED.into());
        }
        let source = GetClipboardData(format).map_err(|_| UNSUPPORTED)?;
        if !is_gdi(format) {
            let size = GlobalSize(HGLOBAL(source.0));
            if size == 0 || size > remaining {
                return Err(UNSUPPORTED.into());
            }
            remaining -= size;
        }
        let handle = OleDuplicateData(source, CLIPBOARD_FORMAT(format as u16), GMEM_MOVEABLE);
        if handle.is_invalid() {
            return Err(UNSUPPORTED.into());
        }
        backup.push(Block { format, handle });
    }
}

unsafe fn restore(_lock: &Lock, backup: Vec<Block>) -> Result<(), String> {
    EmptyClipboard().map_err(|_| RESTORE_FAILED)?;
    let mut failed = false;
    for block in backup {
        failed |= block.publish().is_err();
    }
    if failed {
        return Err(RESTORE_FAILED.into());
    }
    Ok(())
}

fn key(vk: VIRTUAL_KEY, up: bool) -> INPUT {
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                dwFlags: if up {
                    KEYEVENTF_KEYUP
                } else {
                    Default::default()
                },
                ..Default::default()
            },
        },
    }
}

fn send_paste(target: &Target, id: &str) -> Result<(), String> {
    if modifiers_down() || Focus::current()? != target.focus {
        return Err(INVALID_TARGET.into());
    }
    let active = ACTIVE.lock().map_err(|_| INVALID_TARGET)?;
    if active.as_str() != id {
        return Err("cancelled".into());
    }
    if matches!(target.anchor, Some(Anchor::Native(..))) {
        target.focus.send(WM_PASTE).ok_or(NOT_WRITABLE)?;
        return Ok(());
    }
    let events = [
        key(VK_CONTROL, false),
        key(VK_V, false),
        key(VK_V, true),
        key(VK_CONTROL, true),
    ];
    let sent = unsafe { SendInput(&events, size_of::<INPUT>() as i32) };
    if sent != events.len() as u32 {
        if sent > 0 {
            unsafe {
                SendInput(&events[2..], size_of::<INPUT>() as i32);
            }
        }
        return Err(NOT_WRITABLE.into());
    }
    Ok(())
}

fn confirm(target: &Target) -> Result<(), String> {
    // SendInput completes before the target processes Ctrl+V. Keep the offered text available
    // until the same editor advances its caret, or the observation deadline is reached.
    let start = Instant::now();
    let native = matches!(target.anchor, Some(Anchor::Native(..)));
    loop {
        if !native {
            sleep(Duration::from_millis(45));
        }
        let Ok(after) = capture(false) else { break };
        if target.paste_observed(&after) {
            return Ok(());
        }
        if native
            || after.focus != target.focus
            || after.automation_id != target.automation_id
            || after.context.sensitive
            || start.elapsed() >= Duration::from_millis(750)
        {
            break;
        }
    }
    Err("assistantPasteUnconfirmed".into())
}

pub(super) fn paste(target: &Target, text: &str, id: &str) -> Result<(), String> {
    static PASTE: Mutex<()> = Mutex::new(());
    let _serial = PASTE.try_lock().map_err(|_| BUSY)?;
    let utf16: Vec<_> = text
        .replace("\r\n", "\n")
        .replace('\n', "\r\n")
        .encode_utf16()
        .chain([0])
        .collect();
    unsafe {
        let owner = Owner(
            CreateWindowExW(
                Default::default(),
                w!("STATIC"),
                None,
                Default::default(),
                0,
                0,
                0,
                0,
                Some(HWND_MESSAGE),
                None,
                None,
                None,
            )
            .map_err(|_| BUSY)?,
        );
        let exclude = RegisterClipboardFormatW(w!("ExcludeClipboardContentFromMonitorProcessing"));
        if exclude == 0 {
            return Err(BUSY.into());
        }
        let privacy = Block::new(exclude, [0u8; 4].as_ptr(), 4)?;
        let value = Block::new(
            CF_UNICODETEXT.0.into(),
            utf16.as_ptr().cast(),
            utf16.len() * 2,
        )?;
        let lock = Lock::acquire(&owner, Duration::from_millis(100))?;
        let backup = snapshot(&lock)?;
        let original = GetClipboardSequenceNumber();
        drop(lock);
        // Resolving delayed clipboard formats can take time. Recheck focus outside the lock.
        target.verify()?;
        let lock = Lock::acquire(&owner, Duration::from_millis(50))?;
        if original != GetClipboardSequenceNumber()
            || ACTIVE.lock().map_err(|_| INVALID_TARGET)?.as_str() != id
        {
            return Err(BUSY.into());
        }
        EmptyClipboard().map_err(|_| BUSY)?;
        if let Err(error) = privacy.publish().and_then(|_| value.publish()) {
            restore(&lock, backup)?;
            return Err(error);
        }
        drop(lock);
        let sequence = GetClipboardSequenceNumber();
        let result = if GetClipboardOwner().ok() == Some(owner.0) {
            send_paste(target, id).and_then(|_| confirm(target))
        } else {
            Err(BUSY.into())
        };
        let lock = Lock::acquire(&owner, Duration::from_millis(750)).map_err(|_| RESTORE_FAILED)?;
        if GetClipboardOwner().ok() == Some(owner.0) && GetClipboardSequenceNumber() == sequence {
            restore(&lock, backup)?;
        }
        result
    }
}
