use super::{Context, Target, CHANGED, MAX_SELECTION, UNAVAILABLE};
use core_foundation::{
    array::CFArray,
    base::{Boolean, CFRange, CFType, CFTypeID, CFTypeRef, TCFType},
    string::{CFString, CFStringRef},
};
use std::ptr;

#[repr(C)]
struct Point {
    x: f64,
    y: f64,
}

#[link(name = "Carbon", kind = "framework")]
extern "C" {
    fn IsSecureEventInputEnabled() -> Boolean;
}

#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    fn AXIsProcessTrusted() -> Boolean;
    fn AXUIElementCreateSystemWide() -> CFTypeRef;
    fn AXUIElementGetPid(element: CFTypeRef, pid: *mut i32) -> i32;
    fn AXUIElementSetMessagingTimeout(element: CFTypeRef, seconds: f32) -> i32;
    fn AXUIElementCopyAttributeValue(
        element: CFTypeRef,
        key: CFStringRef,
        value: *mut CFTypeRef,
    ) -> i32;
    fn AXUIElementIsAttributeSettable(
        element: CFTypeRef,
        key: CFStringRef,
        writable: *mut Boolean,
    ) -> i32;
    fn AXUIElementSetAttributeValue(element: CFTypeRef, key: CFStringRef, value: CFTypeRef) -> i32;
    fn AXUIElementGetTypeID() -> CFTypeID;
    fn AXValueGetTypeID() -> CFTypeID;
    fn AXValueGetValue(value: CFTypeRef, kind: u32, range: *mut CFRange) -> bool;
    fn CGEventCreate(source: CFTypeRef) -> CFTypeRef;
    fn CGEventGetLocation(event: CFTypeRef) -> Point;
    fn CGEventSourceButtonState(source: i32, button: u32) -> bool;
}

fn owned(raw: CFTypeRef) -> Option<CFType> {
    // Only called with retained Create/Copy results.
    (!raw.is_null()).then(|| unsafe { CFType::wrap_under_create_rule(raw) })
}

fn attribute(element: &CFType, key: &str) -> Option<CFType> {
    let name = CFString::new(key);
    let mut value = ptr::null();
    let status = unsafe {
        AXUIElementCopyAttributeValue(
            element.as_CFTypeRef(),
            name.as_concrete_TypeRef(),
            &mut value,
        )
    };
    (status == 0).then(|| owned(value)).flatten()
}

fn string(element: &CFType, key: &str) -> Option<String> {
    Some(
        attribute(element, key)?
            .downcast_into::<CFString>()?
            .to_string(),
    )
}

fn selection_range(field: &CFType) -> Option<CFRange> {
    const AX_RANGE: u32 = 4;
    if let Some(ranges) = attribute(field, "AXSelectedTextRanges") {
        if ranges.downcast_into::<CFArray>()?.len() > 1 {
            return None;
        }
    }
    let value = attribute(field, "AXSelectedTextRange")?;
    let mut range = CFRange::init(0, 0);
    let valid = unsafe {
        value.type_of() == AXValueGetTypeID()
            && AXValueGetValue(value.as_CFTypeRef(), AX_RANGE, &mut range)
    };
    (valid && range.location >= 0 && range.length >= 0).then_some(range)
}

#[derive(PartialEq)]
pub(super) struct Focus {
    pid: i32,
    window: Option<CFType>,
    field: CFType,
    range: Option<CFRange>,
}

// These retained AXUIElement references identify remote controls. The snapshot only
// compares their identity across threads. All writes use a fresh local capture.
unsafe impl Send for Focus {}
unsafe impl Sync for Focus {}

fn focused() -> Option<CFType> {
    let system = owned(unsafe { AXUIElementCreateSystemWide() })?;
    let field = attribute(&system, "AXFocusedUIElement")
        .filter(|e| e.type_of() == unsafe { AXUIElementGetTypeID() })?;
    // Applying this to the system-wide object would change other AX clients in Nola.
    unsafe { AXUIElementSetMessagingTimeout(field.as_CFTypeRef(), 0.25) };
    Some(field)
}

fn protected(field: &CFType) -> Result<bool, &'static str> {
    let mut node = field.clone();
    for _ in 0..=3 {
        let role = string(&node, "AXRole").ok_or(UNAVAILABLE)?;
        if role == "AXSecureTextField"
            || string(&node, "AXSubrole").as_deref() == Some("AXSecureTextField")
        {
            return Ok(true);
        }
        if matches!(role.as_str(), "AXWindow" | "AXApplication") {
            break;
        }
        let Some(parent) = attribute(&node, "AXParent") else {
            break;
        };
        if parent.type_of() != unsafe { AXUIElementGetTypeID() } {
            return Err(UNAVAILABLE);
        }
        node = parent;
    }
    Ok(false)
}

pub(super) fn capture(read_selection: bool) -> Result<Target, &'static str> {
    if unsafe { IsSecureEventInputEnabled() } != 0 {
        return Err("sensitive");
    }
    if unsafe { AXIsProcessTrusted() } == 0 {
        return Err("accessibilityPermissionRequired");
    }
    let field = focused().ok_or(UNAVAILABLE)?;
    let mut pid = 0;
    if unsafe { AXUIElementGetPid(field.as_CFTypeRef(), &mut pid) } != 0
        || pid <= 0
        || pid as u32 == std::process::id()
    {
        return Err(UNAVAILABLE);
    }
    let window =
        attribute(&field, "AXWindow").filter(|w| w.type_of() == unsafe { AXUIElementGetTypeID() });
    let sensitive = protected(&field)?;
    let mut context = Context {
        sensitive,
        ..Context::default()
    };
    let mut range = None;
    if !sensitive {
        // xcap identifies the active application by PID, not its individual windows.
        // Never expose a screenshot target when multiple windows match.
        let title = window.as_ref().and_then(|w| string(w, "AXTitle"));
        let windows = xcap::Window::all().unwrap_or_default();
        let mut matches = windows.iter().filter(|w| w.pid().ok() == Some(pid as u32));
        if let Some(first) = matches.next() {
            context.app = first.app_name().unwrap_or_default();
            context.process = context.app.clone();
            let mut candidates = std::iter::once(first).chain(matches).filter(|w| {
                title
                    .as_ref()
                    .is_none_or(|t| w.title().ok().as_ref() == Some(t))
            });
            if let Some(candidate) = candidates.next() {
                if window.is_some() && candidates.next().is_none() {
                    context.window = candidate.id().map(|id| id.to_string()).unwrap_or_default();
                }
            }
        }
        range = selection_range(&field);
        let mut writable = 0;
        let key = CFString::new("AXSelectedText");
        let status = unsafe {
            AXUIElementIsAttributeSettable(
                field.as_CFTypeRef(),
                key.as_concrete_TypeRef(),
                &mut writable,
            )
        };
        if status == 0 && writable == 0 {
            context.editable = Some(false);
        } else if status == 0 && range.is_some() && window.is_some() {
            context.editable = Some(true);
        } else if writable != 0 {
            context.truncated = true;
        }
        if let Some(selection) = range.filter(|r| r.length > 0) {
            let len = selection.length as usize;
            if read_selection && len <= MAX_SELECTION {
                context.selected = string(&field, "AXSelectedText")
                    .filter(|text| text.encode_utf16().count() == len);
            }
            context.truncated = context.selected.is_none();
        }
    }
    Ok(Target {
        context,
        focus: Focus {
            pid,
            window,
            field,
            range,
        },
    })
}

pub(super) fn insert(target: &Target, text: &str, id: &str) -> Result<(), &'static str> {
    let key = CFString::new("AXSelectedText");
    let value = CFString::new(text);
    let field = focused().ok_or(CHANGED)?;
    if field != target.focus.field
        || unsafe { IsSecureEventInputEnabled() } != 0
        || protected(&field)?
        || selection_range(&field) != target.focus.range
        || target
            .context
            .selected
            .as_ref()
            .is_some_and(|old| string(&field, "AXSelectedText").as_ref() != Some(old))
    {
        return Err(CHANGED);
    }
    super::ensure_active(id)?;
    let status = unsafe {
        AXUIElementSetAttributeValue(
            field.as_CFTypeRef(),
            key.as_concrete_TypeRef(),
            value.as_CFTypeRef(),
        )
    };
    (status == 0).then_some(()).ok_or(UNAVAILABLE)
}

#[derive(Default)]
pub(super) struct Pointer;

impl Pointer {
    pub(super) fn sample(&mut self, outside: bool) -> Option<(i32, i32, u8)> {
        let event = owned(unsafe { CGEventCreate(ptr::null()) })?;
        let point = unsafe { CGEventGetLocation(event.as_CFTypeRef()) };
        let down = |button| u8::from(unsafe { CGEventSourceButtonState(0, button) });
        let mut buttons = down(0);
        if outside {
            buttons |= (down(1) << 1) | (down(2) << 2);
        }
        Some((point.x as i32, point.y as i32, buttons))
    }
}
