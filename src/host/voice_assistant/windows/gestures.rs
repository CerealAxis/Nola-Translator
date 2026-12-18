use std::{
    collections::VecDeque,
    time::{Duration, Instant},
};
use windows::Win32::{
    Foundation::POINT,
    UI::{
        Input::KeyboardAndMouse::{
            GetAsyncKeyState, GetDoubleClickTime, VK_LBUTTON, VK_MBUTTON, VK_RBUTTON,
        },
        WindowsAndMessaging::{
            GetAncestor, GetCursorPos, GetForegroundWindow, GetSystemMetrics, WindowFromPoint,
            GA_ROOT, SM_CXDOUBLECLK, SM_CYDOUBLECLK,
        },
    },
};

#[derive(Default)]
pub(crate) struct Gesture {
    down: bool,
    last_click: Option<(Instant, POINT, usize)>,
    streak: u8,
    motion: VecDeque<(Instant, POINT)>,
    fired: Option<Instant>,
}

impl Gesture {
    pub(crate) fn sample(&mut self, outside: bool) -> Option<(i32, i32, u8)> {
        let mut point = POINT::default();
        unsafe { GetCursorPos(&mut point).ok()? };
        let down = |key| u8::from(unsafe { GetAsyncKeyState(key) < 0 });
        let mut buttons = down(VK_LBUTTON.0.into());
        if outside {
            buttons |= (down(VK_RBUTTON.0.into()) << 1) | (down(VK_MBUTTON.0.into()) << 2);
        }
        Some((point.x, point.y, buttons))
    }
}

fn reversed_enough(points: impl Iterator<Item = i32>, threshold: i32) -> bool {
    let mut points = points;
    let Some(mut last) = points.next() else {
        return false;
    };
    let mut direction = 0;
    let mut strokes = 0;
    for position in points {
        let delta = position - last;
        if delta * direction > 0 {
            last = position;
        } else if delta.abs() >= threshold {
            direction = delta.signum();
            strokes += 1;
            last = position;
        }
    }
    strokes >= 4
}

pub(crate) fn poll_gesture(
    state: &mut Gesture,
    (x, y, buttons): (i32, i32, u8),
    shake: bool,
    sensitivity: u8,
    clicks: u8,
) -> Option<bool> {
    if !shake && clicks < 2 {
        return None;
    }
    let now = Instant::now();
    let point = POINT { x, y };
    let pressed = buttons & 1 != 0;
    let click = pressed && !state.down;
    state.down = pressed;
    if state
        .fired
        .is_some_and(|t| now.duration_since(t) < Duration::from_millis(1200))
    {
        return None;
    }
    let mut triggered = None;
    if clicks >= 2 && click {
        unsafe {
            let hwnd = WindowFromPoint(point);
            if GetAncestor(hwnd, GA_ROOT) != GetForegroundWindow() {
                state.last_click = None;
                return None;
            }
            let same = state.last_click.is_some_and(|(at, origin, window)| {
                window == hwnd.0 as usize
                    && now.duration_since(at).as_millis() <= GetDoubleClickTime().into()
                    && (point.x - origin.x).abs() <= GetSystemMetrics(SM_CXDOUBLECLK)
                    && (point.y - origin.y).abs() <= GetSystemMetrics(SM_CYDOUBLECLK)
            });
            state.last_click = Some((now, point, hwnd.0 as usize));
            state.streak = if same {
                state.streak.saturating_add(1)
            } else {
                1
            };
            if state.streak >= clicks {
                triggered = Some(true);
            }
        }
    }
    if shake && !pressed {
        while state
            .motion
            .front()
            .is_some_and(|(t, _)| now.duration_since(*t) > Duration::from_millis(550))
        {
            state.motion.pop_front();
        }
        state.motion.push_back((now, point));
        let threshold = 130 - i32::from(sensitivity.min(100));
        if reversed_enough(state.motion.iter().map(|(_, p)| p.x), threshold)
            || reversed_enough(state.motion.iter().map(|(_, p)| p.y), threshold)
        {
            triggered = Some(false);
        }
    } else {
        state.motion.clear();
    }
    if triggered.is_some() {
        state.fired = Some(now);
        state.motion.clear();
        state.last_click = None;
    }
    triggered
}
