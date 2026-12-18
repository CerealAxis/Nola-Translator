use super::{err, platform, LABEL};
use crate::{read_json, screen, Desktop, Reply};
use serde_json::{json, Value};
use std::{
    sync::atomic::{AtomicBool, AtomicU64, Ordering},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, Monitor, PhysicalPosition, PhysicalSize, WebviewWindow};

const FILE: &str = "voice-assistant-position.json";
static TEMPORARY: AtomicBool = AtomicBool::new(false);
static REVISION: AtomicU64 = AtomicU64::new(0);

fn center(win: &WebviewWindow) -> Result<(f64, f64), String> {
    let p = win.outer_position().map_err(err)?;
    let s = win.outer_size().map_err(err)?;
    Ok((
        p.x as f64 + s.width as f64 / 2.,
        p.y as f64 + s.height as f64 / 2.,
    ))
}

fn monitor_at(app: &AppHandle, (x, y): (f64, f64)) -> Result<Monitor, String> {
    app.monitor_from_point(x, y)
        .ok()
        .flatten()
        .or_else(|| app.primary_monitor().ok().flatten())
        .ok_or_else(|| "targetUnavailable".into())
}

fn cursor_anchor(app: &AppHandle) -> Result<(Monitor, (f64, f64)), String> {
    let cursor = app.cursor_position().map_err(err)?;
    // On macOS Tao reports cursor pixels at the primary scale but queries displays in points.
    #[cfg(target_os = "macos")]
    let cursor = cursor.to_logical::<f64>(
        app.primary_monitor()
            .map_err(err)?
            .ok_or("targetUnavailable")?
            .scale_factor(),
    );
    let monitor = monitor_at(app, (cursor.x, cursor.y))?;
    #[cfg(target_os = "macos")]
    let cursor = cursor.to_physical::<f64>(monitor.scale_factor());
    Ok((monitor, (cursor.x, cursor.y)))
}

pub(super) async fn save(app: &AppHandle, reset: bool) -> Reply {
    let revision = REVISION.fetch_add(1, Ordering::AcqRel) + 1;
    if reset {
        return screen::save(app, FILE, &Value::Null);
    }
    if TEMPORARY.load(Ordering::Acquire) {
        return Ok(Value::Null);
    }
    // Windows posts the drag message asynchronously. Wait for release before reading bounds.
    let released = tokio::task::spawn_blocking(move || {
        let mut pointer = platform::Gesture::default();
        let start = Instant::now();
        while pointer
            .sample(false)
            .is_some_and(|(_, _, buttons)| buttons & 1 != 0)
        {
            if REVISION.load(Ordering::Acquire) != revision
                || start.elapsed() > Duration::from_secs(30)
            {
                return false;
            }
            std::thread::sleep(Duration::from_millis(30));
        }
        std::thread::sleep(Duration::from_millis(40));
        true
    })
    .await
    .map_err(err)?;
    if !released || REVISION.load(Ordering::Acquire) != revision {
        return Ok(Value::Null);
    }
    let win = app.get_webview_window(LABEL).ok_or("targetUnavailable")?;
    if !win.is_visible().map_err(err)? || TEMPORARY.load(Ordering::Acquire) {
        return Ok(Value::Null);
    }
    let (x, y) = center(&win)?;
    let monitor = win
        .current_monitor()
        .map_err(err)?
        .ok_or("targetUnavailable")?;
    let area = monitor.work_area();
    let relative = |point: f64, origin: i32, size: u32| {
        ((point - origin as f64) / size.max(1) as f64).clamp(0., 1.)
    };
    screen::save(
        app,
        FILE,
        &json!({
            "monitor": monitor.name(), "x": x, "y": y,
            "displayX": monitor.position().x, "displayY": monitor.position().y,
            "relativeX": relative(x, area.position.x, area.size.width),
            "relativeY": relative(y, area.position.y, area.size.height)
        }),
    )
}

fn restore(app: &AppHandle) -> Result<(Monitor, Option<(f64, f64)>), String> {
    let saved = read_json(&app.state::<Desktop>().root.join(FILE));
    let Some((x, y)) = saved["x"].as_f64().zip(saved["y"].as_f64()) else {
        return Ok((cursor_anchor(app)?.0, None));
    };
    let Some((rx, ry)) = saved["relativeX"].as_f64().zip(saved["relativeY"].as_f64()) else {
        return Ok((monitor_at(app, (x, y))?, Some((x, y))));
    };
    let monitor = if let Some(name) = saved["monitor"].as_str() {
        let origin_x = saved["displayX"].as_f64().unwrap_or(x) as i32;
        let origin_y = saved["displayY"].as_f64().unwrap_or(y) as i32;
        app.available_monitors()
            .unwrap_or_default()
            .into_iter()
            .filter(|m| m.name().is_some_and(|n| n == name))
            .min_by_key(|m| {
                let p = m.position();
                p.x.abs_diff(origin_x)
                    .saturating_add(p.y.abs_diff(origin_y))
            })
            .or_else(|| app.primary_monitor().ok().flatten())
            .ok_or("targetUnavailable")?
    } else {
        monitor_at(app, (x, y))?
    };
    let area = monitor.work_area();
    let x = area.position.x as f64 + rx.clamp(0., 1.) * area.size.width as f64;
    let y = area.position.y as f64 + ry.clamp(0., 1.) * area.size.height as f64;
    Ok((monitor, Some((x, y))))
}

pub(super) fn layout(win: &WebviewWindow, request: &Value) -> Result<(), String> {
    REVISION.fetch_add(1, Ordering::AcqRel);
    let app = win.app_handle();
    let (monitor, point) = match request["anchor"].as_str() {
        Some("cursor") => {
            TEMPORARY.store(true, Ordering::Release);
            let (monitor, (x, y)) = cursor_anchor(app)?;
            let scale = monitor.scale_factor();
            (monitor, Some((x + 40. * scale, y + 35. * scale)))
        }
        Some("keep") if win.is_visible().unwrap_or(false) => {
            let point = center(win)?;
            match win.current_monitor().map_err(err)? {
                Some(monitor) => (monitor, Some(point)),
                None => restore(app)?,
            }
        }
        _ => {
            TEMPORARY.store(false, Ordering::Release);
            restore(app)?
        }
    };
    let area = monitor.work_area();
    let scale = monitor.scale_factor();
    let px =
        |key: &str| (request[key].as_f64().unwrap_or(64.).clamp(32., 960.) * scale).round() as u32;
    let width = px("width").min(area.size.width);
    let height = px("height").min(area.size.height);
    let fit = |center: f64, start: i32, span: u32, size: u32| {
        let offset = center - start as f64 - size as f64 / 2.;
        start + offset.round().clamp(0., (span - size) as f64) as i32
    };
    let (x, y) = point.unwrap_or((
        area.position.x as f64 + area.size.width as f64 - width as f64 / 2. - 22. * scale,
        area.position.y as f64 + area.size.height as f64 / 2.,
    ));
    let position = PhysicalPosition::new(
        fit(x, area.position.x, area.size.width, width),
        fit(y, area.position.y, area.size.height, height),
    );
    let size = PhysicalSize::new(width, height);
    #[cfg(target_os = "macos")]
    let (position, size) = (
        position.to_logical::<f64>(scale),
        size.to_logical::<f64>(scale),
    );
    win.set_position(position).map_err(err)?;
    win.set_size(size).map_err(err)
}
