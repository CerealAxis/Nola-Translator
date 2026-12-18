use super::{Anchor, Context, Focus};
use windows::Win32::{
    System::{
        Com::{
            CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
            COINIT_MULTITHREADED,
        },
        Ole::{
            SafeArrayDestroy, SafeArrayGetDim, SafeArrayGetElement, SafeArrayGetElemsize,
            SafeArrayGetLBound, SafeArrayGetUBound,
        },
    },
    UI::Accessibility::{
        CUIAutomation8, IUIAutomation2, IUIAutomationElement, IUIAutomationTextPattern,
        IUIAutomationTextRange, IUIAutomationValuePattern, TextPatternRangeEndpoint_End as END,
        TextPatternRangeEndpoint_Start as START, TextUnit_Character, UIA_ButtonControlTypeId,
        UIA_DocumentControlTypeId, UIA_EditControlTypeId, UIA_HyperlinkControlTypeId,
        UIA_IsReadOnlyAttributeId, UIA_ListItemControlTypeId, UIA_TextControlTypeId,
        UIA_TextPatternId, UIA_ValuePatternId,
    },
};

struct Apartment;

impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() }
    }
}

// Never retain COM proxies across the asynchronous recognition and translation steps.
unsafe fn runtime_id(element: &IUIAutomationElement) -> Option<Vec<i32>> {
    let array = element.GetRuntimeId().ok()?;
    if array.is_null() {
        return None;
    }
    let result = (|| {
        if SafeArrayGetDim(array) != 1 || SafeArrayGetElemsize(array) != 4 {
            return None;
        }
        let first = SafeArrayGetLBound(array, 1).ok()?;
        let last = SafeArrayGetUBound(array, 1).ok()?;
        if !(0..128).contains(&last.checked_sub(first)?) {
            return None;
        }
        let mut id = Vec::new();
        for index in first..=last {
            let mut value = 0_i32;
            SafeArrayGetElement(array, &index, (&mut value as *mut i32).cast()).ok()?;
            id.push(value);
        }
        Some(id)
    })();
    let _ = SafeArrayDestroy(array);
    result
}

unsafe fn writable(element: &IUIAutomationElement, range: &IUIAutomationTextRange) -> Option<bool> {
    if !element.CurrentIsEnabled().ok()?.as_bool() {
        return Some(false);
    }
    let kind = element.CurrentControlType().ok()?;
    if kind != UIA_EditControlTypeId && kind != UIA_DocumentControlTypeId {
        return Some(false);
    }
    let value_readonly = element
        .GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
        .and_then(|value| value.CurrentIsReadOnly())
        .ok()
        .map(|val| val.as_bool());
    let range_readonly = range
        .GetAttributeValue(UIA_IsReadOnlyAttributeId)
        .ok()
        .and_then(|val| bool::try_from(&val).ok());
    match (value_readonly, range_readonly) {
        (Some(true), _) | (_, Some(true)) => Some(false),
        (Some(false), _) | (_, Some(false)) => Some(true),
        _ => None,
    }
}

unsafe fn text_range(
    element: &IUIAutomationElement,
    context: &mut Context,
    read_selection: bool,
    focused: bool,
) -> Option<Anchor> {
    const LIMIT: i32 = 64_000;
    let pattern: IUIAutomationTextPattern = element.GetCurrentPatternAs(UIA_TextPatternId).ok()?;
    let selection = pattern.GetSelection().ok()?;
    let count = selection.Length().ok()?;
    if count != 1 {
        context.truncated |= count > 1;
        return None;
    }
    let range = selection.GetElement(0).ok()?;
    let has_selection = range.CompareEndpoints(START, &range, END).ok()? != 0;
    if !focused && !has_selection {
        return None;
    }
    context.editable = if focused && context.editable != Some(false) {
        writable(element, &range).or(context.editable)
    } else {
        Some(false)
    };
    if has_selection {
        context.truncated = true;
        if read_selection {
            context.selected = range
                .GetText(LIMIT + 1)
                .ok()
                .filter(|text| !text.is_empty() && text.len() <= LIMIT as usize)
                .and_then(|text| String::from_utf16(&text).ok());
            context.truncated = context.selected.is_none();
        }
    }
    if !focused || (!has_selection && context.editable != Some(true)) {
        return None;
    }
    // Both probes can compare endpoints without reading text during the privacy check.
    let document = pattern.DocumentRange().ok()?;
    let start = range
        .MoveEndpointByUnit(START, TextUnit_Character, -LIMIT)
        .ok()?;
    if start > 0 || range.CompareEndpoints(START, &document, START).ok()? != 0 {
        return None;
    }
    let end = if has_selection {
        let end = range
            .MoveEndpointByUnit(END, TextUnit_Character, -2 * LIMIT)
            .ok()?;
        if end >= start || range.CompareEndpoints(END, &document, START).ok()? != 0 {
            return None;
        }
        end
    } else {
        start
    };
    Some(Anchor::Automation(start, end))
}

pub(super) fn inspect(
    focus: &Focus,
    context: &mut Context,
    read_selection: bool,
    focused_id: &mut Option<Vec<i32>>,
) -> Option<Anchor> {
    // Do not authorize screenshots or paste when an inaccessible UIA provider cannot rule out a password.
    context.sensitive = true;
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok().ok()?;
        let _apartment = Apartment;
        let automation: IUIAutomation2 =
            CoCreateInstance(&CUIAutomation8, None, CLSCTX_INPROC_SERVER).ok()?;
        automation.SetTransactionTimeout(400).ok()?;
        automation.SetConnectionTimeout(400).ok()?;
        let mut element = automation.GetFocusedElement().ok()?;
        for depth in 0..6 {
            if element.CurrentProcessId().ok()? as u32 != focus.pid {
                return None;
            }
            context.sensitive = element.CurrentIsPassword().ok()?.as_bool();
            if context.sensitive {
                context.editable = Some(false);
                return None;
            }
            if depth == 0 {
                *focused_id = runtime_id(&element);
            }
            let focused = depth == 0 && element.CurrentHasKeyboardFocus().ok()?.as_bool();
            let anchor = text_range(&element, context, read_selection, focused);
            if anchor.is_some() || context.selected.is_some() || context.truncated {
                return anchor;
            }
            if depth == 0 && context.editable.is_none() {
                let kind = element.CurrentControlType().ok()?;
                if [
                    UIA_ButtonControlTypeId,
                    UIA_TextControlTypeId,
                    UIA_HyperlinkControlTypeId,
                    UIA_ListItemControlTypeId,
                ]
                .contains(&kind)
                {
                    context.editable = Some(false);
                }
            }
            if !read_selection || context.editable == Some(true) {
                return None;
            }
            // A browser may focus a text leaf. Its document ancestor can expose a read-only selection.
            element = automation
                .RawViewWalker()
                .ok()?
                .GetParentElement(&element)
                .ok()?;
        }
        None
    }
}
