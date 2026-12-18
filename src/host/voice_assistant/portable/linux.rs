use super::{Context, Target, CHANGED, MAX_SELECTION, UNAVAILABLE};
use dbus::{
    blocking::{stdintf::org_freedesktop_dbus::Properties, Connection, Proxy},
    strings::BusName,
    Path,
};
use std::{
    collections::{HashMap, VecDeque},
    time::{Duration, Instant},
};
use x11rb::{
    connection::Connection as _,
    protocol::xproto::{ConnectionExt, KeyButMask},
    rust_connection::RustConnection,
};

const ACCESSIBLE: &str = "org.a11y.atspi.Accessible";
const TEXT: &str = "org.a11y.atspi.Text";
const EDITABLE: &str = "org.a11y.atspi.EditableText";
const ROOT: &str = "/org/a11y/atspi/accessible/root";
const TIMEOUT: Duration = Duration::from_millis(120);
// AT-SPI StateType bit offsets and Role enum from atspi-constants.h.
const ACTIVE: u32 = 1;
const EDITABLE_STATE: u32 = 7;
const FOCUSED: u32 = 12;
const READ_ONLY: u32 = 43;
const PASSWORD_TEXT: u32 = 40;
type Node = (String, Path<'static>);
type Object<'a> = Proxy<'static, &'a Connection>;

fn wayland() -> bool {
    std::env::var_os("WAYLAND_DISPLAY").is_some()
        || std::env::var("XDG_SESSION_TYPE").is_ok_and(|s| s.eq_ignore_ascii_case("wayland"))
}

fn connect() -> Option<Connection> {
    let session = Connection::new_session().ok()?;
    let bus = session.with_proxy("org.a11y.Bus", "/org/a11y/bus", TIMEOUT);
    let (address,): (String,) = bus.method_call("org.a11y.Bus", "GetAddress", ()).ok()?;
    Connection::new_address(&address).ok()
}

fn object<'a>(bus: &'a Connection, node: &Node) -> Option<Object<'a>> {
    let name = BusName::new(node.0.clone()).ok()?;
    Some(bus.with_proxy(name, node.1.clone(), TIMEOUT))
}

fn children(obj: &Object<'_>) -> Option<Vec<Node>> {
    let (nodes,): (Vec<Node>,) = obj.method_call(ACCESSIBLE, "GetChildren", ()).ok()?;
    Some(nodes)
}

fn states(obj: &Object<'_>) -> Option<Vec<u32>> {
    let (states,): (Vec<u32>,) = obj.method_call(ACCESSIBLE, "GetState", ()).ok()?;
    Some(states)
}

fn has(bits: &[u32], state: u32) -> bool {
    bits.get((state / 32) as usize)
        .is_some_and(|word| word & (1 << (state % 32)) != 0)
}

fn focused(bus: &Connection, frame: &Node, deadline: Instant) -> Option<Node> {
    let root = object(bus, frame)?;
    // Collection.GetMatches lets large applications locate focus in one round trip.
    // Match all specified states, no attribute, role or interface constraints.
    const MATCH_ALL: i32 = 1;
    let rule = (
        vec![1i32 << FOCUSED, 0],
        MATCH_ALL,
        HashMap::<String, String>::new(),
        MATCH_ALL,
        vec![0i32; 4],
        MATCH_ALL,
        Vec::<String>::new(),
        MATCH_ALL,
        false,
    );
    let matches: Result<(Vec<Node>,), _> = root.method_call(
        "org.a11y.atspi.Collection",
        "GetMatches",
        (rule, 1u32, 2i32, true),
    );
    if let Ok((nodes,)) = matches {
        if nodes.len() > 1 {
            return None;
        }
        if let Some(node) = nodes.into_iter().next().filter(|n| n.0 == frame.0) {
            return Some(node);
        }
    }
    // Some toolkits implement Accessible without Collection.
    let mut queue = VecDeque::from([frame.clone()]);
    for _ in 0..180 {
        if Instant::now() >= deadline {
            break;
        }
        let node = queue.pop_front()?;
        let Some(obj) = object(bus, &node) else {
            continue;
        };
        if states(&obj).is_some_and(|bits| has(&bits, FOCUSED)) {
            return Some(node);
        }
        if let Some(nodes) = children(&obj) {
            let budget = 180usize.saturating_sub(queue.len());
            queue.extend(nodes.into_iter().filter(|n| n.0 == frame.0).take(budget));
        }
    }
    None
}

#[derive(PartialEq)]
pub(super) struct Focus {
    frame: Node,
    control: Node,
    pid: u32,
    start: i32,
    end: i32,
    count: i32,
}

fn active(bus: &Connection, deadline: Instant) -> Option<(Focus, Context)> {
    let registry = bus.with_proxy("org.a11y.atspi.Registry", ROOT, TIMEOUT);
    let dbus = bus.with_proxy("org.freedesktop.DBus", "/org/freedesktop/DBus", TIMEOUT);
    let window = if wayland() {
        None
    } else {
        let window = xcap::Window::all()
            .ok()?
            .into_iter()
            .find(|w| w.is_focused().unwrap_or(false))?;
        Some((window.pid().ok()?, window.id().ok()?))
    };
    for app in children(&registry)? {
        if Instant::now() >= deadline {
            break;
        }
        let result: Result<(u32,), _> = dbus.method_call(
            "org.freedesktop.DBus",
            "GetConnectionUnixProcessID",
            (app.0.as_str(),),
        );
        let Ok((pid,)) = result else { continue };
        if pid == std::process::id() || window.is_some_and(|(id, _)| id != pid) {
            continue;
        }
        let Some(application) = object(bus, &app) else {
            continue;
        };
        for frame in children(&application).unwrap_or_default() {
            if Instant::now() >= deadline {
                return None;
            }
            if frame.0 != app.0 || !states(&object(bus, &frame)?).is_some_and(|s| has(&s, ACTIVE)) {
                continue;
            }
            let control = focused(bus, &frame, deadline)?;
            let process = std::fs::read_link(format!("/proc/{pid}/exe"))
                .ok()
                .and_then(|path| path.file_name().map(|s| s.to_string_lossy().into_owned()))
                .unwrap_or_default();
            let context = Context {
                app: application.get(ACCESSIBLE, "Name").unwrap_or_default(),
                process,
                window: window.map(|(_, id)| id.to_string()).unwrap_or_default(),
                ..Context::default()
            };
            return Some((
                Focus {
                    frame,
                    control,
                    pid,
                    start: -1,
                    end: -1,
                    count: -1,
                },
                context,
            ));
        }
    }
    None
}

fn text_at(control: &Object<'_>, start: i32, end: i32) -> Option<String> {
    let (text,): (String,) = control.method_call(TEXT, "GetText", (start, end)).ok()?;
    (text.chars().count() == (end - start) as usize).then_some(text)
}

fn selection(control: &Object<'_>) -> Option<(i32, i32)> {
    let (n,): (i32,) = control.method_call(TEXT, "GetNSelections", ()).ok()?;
    match n {
        0 => {
            let offset: i32 = control.get(TEXT, "CaretOffset").ok()?;
            (offset >= 0).then_some((offset, offset))
        }
        1 => control.method_call(TEXT, "GetSelection", (0i32,)).ok(),
        _ => None,
    }
}

fn protected(bus: &Connection, focus: &Focus) -> Option<bool> {
    let mut node = focus.control.clone();
    for _ in 0..=3 {
        let control = object(bus, &node)?;
        let (role,): (u32,) = control.method_call(ACCESSIBLE, "GetRole", ()).ok()?;
        if role == PASSWORD_TEXT {
            return Some(true);
        }
        let attrs: Result<(HashMap<String, String>,), _> =
            control.method_call(ACCESSIBLE, "GetAttributes", ());
        if attrs.is_ok_and(|(a,)| {
            ["text-input-type", "input-type", "type"].iter().any(|key| {
                a.get(*key)
                    .is_some_and(|ty| ty.eq_ignore_ascii_case("password"))
            })
        }) {
            return Some(true);
        }
        if node == focus.frame {
            break;
        }
        let Ok(parent) = control.get::<Node>(ACCESSIBLE, "Parent") else {
            break;
        };
        if parent.0 != focus.control.0 || parent == node {
            break;
        }
        node = parent;
    }
    Some(false)
}

fn inspect(bus: &Connection, read_selection: bool) -> Option<Target> {
    let (mut focus, mut context) = active(bus, Instant::now() + Duration::from_millis(450))?;
    let control = object(bus, &focus.control)?;
    let bits = states(&control)?;
    if !has(&bits, FOCUSED) {
        return None;
    }
    context.sensitive = protected(bus, &focus)?;
    if !context.sensitive {
        let editable = has(&bits, EDITABLE_STATE) && !has(&bits, READ_ONLY);
        context.editable = Some(editable);
        if let Some((start, end)) = selection(&control) {
            focus.count = control.get(TEXT, "CharacterCount").unwrap_or(-1);
            if start < 0 || end < start || end > focus.count {
                return None;
            }
            focus.start = start;
            focus.end = end;
            if end > start {
                if read_selection && (end - start) as usize <= MAX_SELECTION {
                    context.selected = text_at(&control, start, end);
                }
                context.truncated = context.selected.is_none();
            }
        } else if editable {
            context.editable = None;
            context.truncated = true;
        }
    }
    Some(Target { context, focus })
}

pub(super) fn capture(read_selection: bool) -> Result<Target, &'static str> {
    let bus = connect().ok_or("accessibilityPermissionRequired")?;
    inspect(&bus, read_selection).ok_or(UNAVAILABLE)
}

pub(super) fn insert(target: &Target, text: &str, id: &str) -> Result<(), &'static str> {
    let bus = connect().ok_or(UNAVAILABLE)?;
    let focus = &target.focus;
    let control = object(&bus, &focus.control).ok_or(UNAVAILABLE)?;
    let frame = object(&bus, &focus.frame).ok_or(UNAVAILABLE)?;
    let active = || {
        states(&frame).is_some_and(|s| has(&s, ACTIVE))
            && states(&control)
                .is_some_and(|s| has(&s, FOCUSED) && has(&s, EDITABLE_STATE) && !has(&s, READ_ONLY))
    };
    let (start, end) = (focus.start, focus.end);
    if start < 0
        || protected(&bus, focus) != Some(false)
        || !active()
        || selection(&control) != Some((start, end))
        || control.get::<i32>(TEXT, "CharacterCount").ok() != Some(focus.count)
        || target
            .context
            .selected
            .as_ref()
            .is_some_and(|old| text_at(&control, start, end).as_ref() != Some(old))
    {
        return Err(CHANGED);
    }
    // EditableText has no atomic replace. Insert after the selection, then delete
    // the old range only when the exact old and new strings are both present.
    let length = i32::try_from(text.len()).map_err(|_| UNAVAILABLE)?;
    let chars = text.chars().count() as i32;
    let count = focus.count.checked_add(chars).ok_or(UNAVAILABLE)?;
    super::ensure_active(id)?;
    let added: Result<(bool,), _> =
        control.method_call(EDITABLE, "InsertText", (end, text, length));
    if !matches!(added, Ok((true,))) {
        return Err(UNAVAILABLE);
    }
    if !active()
        || control.get::<i32>(TEXT, "CharacterCount").ok() != Some(count)
        || text_at(&control, end, end + chars).as_deref() != Some(text)
    {
        return Err(CHANGED);
    }
    if let Some(original) = &target.context.selected {
        if text_at(&control, start, end).as_ref() != Some(original) {
            return Err(CHANGED);
        }
        super::ensure_active(id)?;
        let removed: Result<(bool,), _> = control.method_call(EDITABLE, "DeleteText", (start, end));
        if !matches!(removed, Ok((true,)))
            || control.get::<i32>(TEXT, "CharacterCount").ok() != Some(count - (end - start))
            || text_at(&control, start, start + chars).as_deref() != Some(text)
        {
            return Err(UNAVAILABLE);
        }
    }
    if active() && super::ensure_active(id).is_ok() {
        let _: Result<(bool,), _> = control.method_call(TEXT, "SetCaretOffset", (start + chars,));
    }
    Ok(())
}

#[derive(Default)]
pub(super) struct Pointer {
    display: Option<(RustConnection, u32)>,
    retry: Option<Instant>,
}

impl Pointer {
    pub(super) fn sample(&mut self, outside: bool) -> Option<(i32, i32, u8)> {
        if self.display.is_none() {
            if self
                .retry
                .is_some_and(|t| t.elapsed() < Duration::from_secs(5))
            {
                return None;
            }
            self.retry = Some(Instant::now());
            if wayland() {
                return None;
            }
            let (conn, screen) = x11rb::connect(None).ok()?;
            let root = conn.setup().roots.get(screen)?.root;
            self.display = Some((conn, root));
        }
        let (conn, root) = self.display.as_ref()?;
        let reply = conn
            .query_pointer(*root)
            .ok()
            .and_then(|cookie| cookie.reply().ok());
        let Some(r) = reply else {
            self.display = None;
            return None;
        };
        let down = |button: KeyButMask| u8::from(u16::from(r.mask) & u16::from(button) != 0);
        let mut buttons = down(KeyButMask::BUTTON1);
        if outside {
            buttons |= (down(KeyButMask::BUTTON3) << 1) | (down(KeyButMask::BUTTON2) << 2);
        }
        Some((r.root_x.into(), r.root_y.into(), buttons))
    }
}
