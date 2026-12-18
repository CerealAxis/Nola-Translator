use super::Context;
use std::time::{Duration, Instant};

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
use linux as platform;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
use macos as platform;

const MAX_SELECTION: usize = 32_000;
const UNAVAILABLE: &str = "targetUnavailable";
const CHANGED: &str = "targetChanged";

pub(super) struct Target {
    pub(super) context: Context,
    focus: platform::Focus,
}

pub(super) fn capture(read_selection: bool) -> Result<Target, String> {
    platform::capture(read_selection).map_err(String::from)
}

pub(super) fn same_focus(left: &Target, right: &Target) -> bool {
    left.focus == right.focus && left.context.window == right.context.window
}

fn ensure_active(id: &str) -> Result<(), &'static str> {
    if super::ACTIVE.lock().map_err(|_| CHANGED)?.as_str() != id {
        return Err(CHANGED);
    }
    Ok(())
}

pub(super) fn deliver(target: &Target, text: &str, id: &str) -> Result<(), String> {
    let context = &target.context;
    if context.sensitive
        || context.truncated
        || context.editable != Some(true)
        || text.trim().is_empty()
        || text.contains('\0')
    {
        return Err(UNAVAILABLE.into());
    }
    let current = capture(context.selected.is_some())?;
    if current.context.sensitive
        || current.context.truncated
        || current.context.editable != Some(true)
        || current.context.selected != context.selected
        || !same_focus(&current, target)
    {
        return Err(CHANGED.into());
    }
    platform::insert(&current, text, id).map_err(String::from)
}

#[derive(Default)]
pub(super) struct Gesture {
    pointer: platform::Pointer,
    pressed: bool,
    last_click: Option<(Instant, i32, i32)>,
    count: u8,
    axes: [Motion; 2],
    fired: Option<Instant>,
}

impl Gesture {
    pub(super) fn sample(&mut self, outside: bool) -> Option<(i32, i32, u8)> {
        self.pointer.sample(outside)
    }
}

#[derive(Default)]
struct Motion {
    extreme: Option<i32>,
    direction: i32,
    reversals: u8,
    started: Option<Instant>,
}

impl Motion {
    fn sample(&mut self, position: i32, threshold: u32, now: Instant) -> bool {
        if self
            .started
            .is_some_and(|t| now.duration_since(t) > Duration::from_millis(550))
        {
            *self = Self::default();
        }
        let delta = position.saturating_sub(*self.extreme.get_or_insert(position));
        if delta.unsigned_abs() >= threshold && delta.signum() != self.direction {
            if self.direction != 0 {
                self.reversals += 1;
            }
            self.started.get_or_insert(now);
            self.direction = delta.signum();
        }
        if delta.signum() == self.direction {
            self.extreme = Some(position);
        }
        self.reversals >= 3
    }
}

pub(super) fn poll_gesture(
    state: &mut Gesture,
    (x, y, buttons): (i32, i32, u8),
    shake: bool,
    sensitivity: u8,
    clicks: u8,
) -> Option<bool> {
    if !shake && clicks < 2 {
        return None;
    }
    let down = buttons & 1 != 0;
    let now = Instant::now();
    let click = down && !state.pressed;
    state.pressed = down;
    if state
        .fired
        .is_some_and(|t| t.elapsed() < Duration::from_millis(1200))
    {
        return None;
    }
    if !shake || down {
        state.axes = Default::default();
    }
    if click && clicks >= 2 {
        let nearby = state.last_click.is_some_and(|(time, px, py)| {
            time.elapsed() <= Duration::from_millis(400)
                && x.abs_diff(px) <= 8
                && y.abs_diff(py) <= 8
        });
        state.count = if nearby {
            state.count.saturating_add(1)
        } else {
            1
        };
        state.last_click = Some((now, x, y));
        if state.count >= clicks {
            state.count = 0;
            state.fired = Some(now);
            return Some(true);
        }
    }
    let threshold = 130 - u32::from(sensitivity.min(100));
    if shake
        && !down
        && (state.axes[0].sample(x, threshold, now) || state.axes[1].sample(y, threshold, now))
    {
        state.fired = Some(now);
        state.axes = Default::default();
        return Some(false);
    }
    None
}
