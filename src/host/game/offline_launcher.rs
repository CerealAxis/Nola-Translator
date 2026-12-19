#![windows_subsystem = "windows"]

use std::{
    io,
    path::{Component, Path},
    process::Command,
};

fn relative(value: &str) -> io::Result<&Path> {
    let path = Path::new(value);
    if value.is_empty()
        || path
            .components()
            .any(|part| !matches!(part, Component::CurDir | Component::Normal(_)))
    {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(path)
}

fn launch() -> io::Result<()> {
    let exe = std::env::current_exe()?;
    let directory = exe.parent().ok_or(io::ErrorKind::NotFound)?;
    let runtime = directory.join("Nola Game");
    if runtime.is_dir() {
        let config = std::fs::read_to_string(runtime.join("launch.txt"))?;
        let mut lines = config.lines();
        let mode = lines.next().ok_or(io::ErrorKind::InvalidData)?;
        let entry = directory.join(relative(lines.next().ok_or(io::ErrorKind::InvalidData)?)?);
        if entry == exe {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let mut player = match mode {
            "native" => {
                let mut command = Command::new(&entry);
                command
                    .current_dir(entry.parent().ok_or(io::ErrorKind::NotFound)?)
                    .args(lines);
                command
            }
            "web" | "renpy" => {
                let exe = Path::new(lines.next().ok_or(io::ErrorKind::InvalidData)?);
                if !exe.is_absolute() {
                    return Err(io::ErrorKind::InvalidData.into());
                }
                let mut command = Command::new(exe);
                if mode == "web" {
                    command.arg("--play-exported-web").arg(directory).arg(entry);
                } else {
                    command.current_dir(directory).arg(directory).arg("run");
                }
                command
            }
            _ => return Err(io::ErrorKind::InvalidData.into()),
        };
        player.spawn()?;
        return Ok(());
    }
    let runtime = directory.join("Nola EasyRPG");
    let config = std::fs::read_to_string(runtime.join("launch.txt"))?;
    let mut lines = config.lines();
    let language = lines.next().ok_or(io::ErrorKind::InvalidData)?;
    let project = relative(lines.next().ok_or(io::ErrorKind::InvalidData)?)?;
    if language.is_empty()
        || !language
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
    {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let project = directory.join(project);
    let mut player = Command::new(runtime.join("Player.exe"));
    player
        .current_dir(&project)
        .arg("--project-path")
        .arg(&project)
        .arg("--language")
        .arg(language)
        .arg("--window");
    if let Some(encoding) = lines.next().filter(|value| !value.is_empty()) {
        player.arg("--encoding").arg(encoding);
    }
    player.spawn()?;
    Ok(())
}

#[link(name = "user32")]
extern "system" {
    fn MessageBoxW(window: usize, text: *const u16, title: *const u16, flags: u32) -> i32;
}

fn main() {
    if let Err(cause) = launch() {
        let text: Vec<_> = format!("Could not start the translated game.\n{cause}")
            .encode_utf16()
            .chain(Some(0))
            .collect();
        let title: Vec<_> = "Nola Translator".encode_utf16().chain(Some(0)).collect();
        unsafe { MessageBoxW(0, text.as_ptr(), title.as_ptr(), 0x10) };
    }
}
