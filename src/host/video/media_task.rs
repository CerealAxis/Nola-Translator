use super::*;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use regex::Regex;
use std::{
    io::{BufReader, Read, Seek, SeekFrom},
    sync::Arc,
    time::Duration,
};
use tempfile::TempDir;
use tokio::{process::Command, sync::watch};

struct Task {
    work: TempDir,
    source: PathBuf,
    ffmpeg: PathBuf,
    stop: watch::Sender<bool>,
    recording: Option<NamedTempFile>,
}
type Tasks = Mutex<HashMap<String, Arc<Task>>>;
static TASKS: LazyLock<Tasks> = LazyLock::new(Default::default);

pub(super) fn cleanup() {
    if let Ok(mut tasks) = TASKS.lock() {
        for (_, task) in tasks.drain() {
            task.stop.send_replace(true);
        }
    }
}

#[derive(serde::Serialize)]
struct SpeechSpan {
    start: f64,
    end: f64,
}

fn silence_spans(log: &str, duration: f64) -> Vec<SpeechSpan> {
    static BOUNDARY: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"silence_(start|end): ([-0-9.]+)").unwrap());
    let mut spans: Vec<SpeechSpan> = Vec::new();
    let mut add = |start: &mut f64, end: f64| {
        let mut push = |start, end| {
            if let Some(previous) = spans.last_mut() {
                if end - previous.start < 24. && start - previous.end < 2. {
                    previous.end = end;
                    return;
                }
            }
            spans.push(SpeechSpan { start, end });
        };
        while end - *start > 24. {
            push(*start, *start + 20.);
            *start += 20.;
        }
        // Match the 16 kHz sample offsets used by clip().
        if (end * 16000.).round() > (*start * 16000.).round() {
            push(*start, end);
        }
    };
    let mut start = 0.;
    for boundary in BOUNDARY.captures_iter(log) {
        let Ok(at) = boundary[2].parse::<f64>() else {
            continue;
        };
        let at = at.clamp(0., duration);
        if &boundary[1] == "start" {
            add(&mut start, at);
        } else {
            start = at;
        }
    }
    add(&mut start, duration);
    spans
}

fn adaptive_spans(levels: &[f64], duration: f64) -> Vec<SpeechSpan> {
    let mut spans = Vec::new();
    let mut start = None;
    let mut last = 0;
    let finish = |spans: &mut Vec<SpeechSpan>, start: Option<usize>, last| {
        if let Some(start) = start {
            let start = start as f64 * 0.04;
            if start < duration {
                spans.push(SpeechSpan {
                    start: (start - 0.1).max(0.),
                    end: (last as f64 * 0.04 + 0.14).min(duration),
                });
            }
        }
    };
    for (block, chunk) in levels.chunks(1500).enumerate() {
        let offset = block * 1500;
        let mut window = levels[offset.saturating_sub(375)..offset + chunk.len()].to_vec();
        let percentile = window.len() * 9 / 10;
        let (_, level, _) = window.select_nth_unstable_by(percentile, f64::total_cmp);
        let threshold = (-55_f64).max(*level - 13.);
        for (index, level) in chunk.iter().enumerate() {
            if *level < threshold {
                continue;
            }
            let i = offset + index;
            if i - last > 6 {
                finish(&mut spans, start.take(), last);
            }
            let first = *start.get_or_insert(i);
            if i - first >= 575 {
                // Cut near an energy minimum when speech has no clear pause.
                let mut cut = i - 3;
                for j in i - 125..i - 3 {
                    if levels[j] < levels[cut] {
                        cut = j;
                    }
                }
                spans.push(SpeechSpan {
                    start: (first as f64 * 0.04 - 0.1).max(0.),
                    end: cut as f64 * 0.04 + 0.02,
                });
                start = Some(cut + 3);
            }
            last = i;
        }
    }
    finish(&mut spans, start, last);
    spans
}

fn open(app: &AppHandle, root: &Path, a: &Value) -> Reply {
    let recording = a["uploadToken"]
        .as_str()
        .map(take_recording_upload)
        .transpose()?;
    let source = if let Some(file) = &recording {
        file.path().to_owned()
    } else if let Some(id) = a["meetingId"].as_str() {
        crate::stores::recording_path(root, id)?
    } else {
        source(key(a)?)?.path.to_path_buf()
    };
    let ffmpeg = crate::media::ffmpeg(app)?;
    let work = tempfile::Builder::new()
        .prefix("nola-video-")
        .tempdir()
        .map_err(err)?;
    let token = Uuid::new_v4().to_string();
    TASKS.lock().map_err(err)?.insert(
        token.clone(),
        Arc::new(Task {
            work,
            source,
            ffmpeg,
            stop: watch::channel(false).0,
            recording,
        }),
    );
    Ok(json!(token))
}
fn number(value: &Value, min: f64, max: f64) -> Result<f64, String> {
    value
        .as_f64()
        .filter(|n| (min..=max).contains(n))
        .ok_or_else(|| "VIDEO_INPUT".into())
}
fn position(value: &Value) -> Result<u64, String> {
    value
        .as_u64()
        .filter(|i| *i < 100000)
        .ok_or_else(|| "VIDEO_INPUT".into())
}
fn pcm(rate: u32) -> Vec<String> {
    vec![
        "-f".into(),
        "s16le".into(),
        "-ar".into(),
        rate.to_string(),
        "-ac".into(),
        "1".into(),
    ]
}
fn args(values: &[&str]) -> Vec<String> {
    values.iter().map(|s| s.to_string()).collect()
}

impl Task {
    fn path(&self, name: &str) -> PathBuf {
        self.work.path().join(name)
    }
    async fn run(&self, cmd: &mut Command) -> Result<std::process::Output, String> {
        let mut stop = self.stop.subscribe();
        if *stop.borrow() {
            return Err("VIDEO_CANCELLED".into());
        }
        #[cfg(windows)]
        cmd.creation_flags(0x08000000);
        let output = tokio::select! {
            _=stop.changed()=>return Err("VIDEO_CANCELLED".into()),
            result=cmd.kill_on_drop(true).output()=>result.map_err(err)?
        };
        if !output.status.success() {
            let message = String::from_utf8_lossy(&output.stderr);
            return Err(message.lines().rev().take(5).collect::<Vec<_>>().join("\n"));
        }
        Ok(output)
    }
    async fn ffmpeg(&self, args: Vec<String>) -> Result<String, String> {
        let mut cmd = Command::new(&self.ffmpeg);
        cmd.current_dir(self.work.path()).args([
            "-nostdin",
            "-hide_banner",
            "-nostats",
            "-y",
            "-protocol_whitelist",
            "file,pipe",
        ]);
        if self.recording.is_some() {
            cmd.args([
                "-format_whitelist",
                "aac,aiff,amr,asf,flac,matroska,webm,mov,mp3,ogg,wav",
            ]);
        }
        cmd.args(args);
        Ok(String::from_utf8_lossy(&self.run(&mut cmd).await?.stderr).into_owned())
    }
    async fn extract(&self, mode: &str, noise: bool) -> Reply {
        let filter = match (mode, noise) {
            ("silence", true) => Some("afftdn,silencedetect=noise=-38dB:d=0.4"),
            ("silence", false) => Some("silencedetect=noise=-38dB:d=0.4"),
            ("waveform" | "adaptive", true) => Some("afftdn"),
            ("waveform" | "adaptive", false) => None,
            _ => return Err("VIDEO_INPUT".into()),
        };
        let mut command = args(&["-i", &self.source.to_string_lossy(), "-map", "0:a:0"]);
        if let Some(filter) = filter {
            command.extend(args(&["-af", filter]));
        }
        command.extend(pcm(16000));
        command.push("source.pcm".into());
        let log = self.ffmpeg(command).await?;
        let file = File::open(self.path("source.pcm")).map_err(err)?;
        let samples = file.metadata().map_err(err)?.len() / 2;
        let duration = samples as f64 / 16000.;
        if mode == "silence" {
            return Ok(json!(silence_spans(&log, duration)));
        }
        let mut data = BufReader::new(file);
        let mut levels = Vec::new();
        let mut frame = [0u8; 1280];
        for index in (0..samples).step_by(640) {
            let len = (samples - index).min(640) as usize * 2;
            data.read_exact(&mut frame[..len]).map_err(err)?;
            let energy = frame[..len]
                .chunks_exact(2)
                .map(|pair| (i16::from_le_bytes([pair[0], pair[1]]) as f64 / 32768.).powi(2))
                .sum::<f64>();
            levels.push(10.0 * (energy / (len / 2) as f64 + 1e-9).log10());
        }
        Ok(if mode == "waveform" {
            let values: Vec<_> = levels
                .into_iter()
                .map(|level| (100. + level).round() as u8)
                .collect();
            json!(values)
        } else {
            json!(adaptive_spans(&levels, duration))
        })
    }
    async fn save_recording(&self, root: &Path, input: &Value) -> Reply {
        if self.recording.is_none() {
            return Err("VIDEO_INPUT".into());
        }
        let samples = fs::metadata(self.path("source.pcm")).map_err(err)?.len() / 2;
        let output = self.path("recording.mp3");
        self.ffmpeg(args(&[
            "-i",
            &self.source.to_string_lossy(),
            "-map",
            "0:a:0",
            "-vn",
            "-c:a",
            "libmp3lame",
            "-q:a",
            "4",
            &output.to_string_lossy(),
        ]))
        .await?;
        crate::stores::save_imported_recording(root, input, &output, (samples + 8) / 16)
    }
    fn clip(&self, span: &Value) -> Reply {
        let mut input = File::open(self.path("source.pcm")).map_err(err)?;
        let length = input.metadata().map_err(err)?.len();
        let offset = |s: &Value| {
            number(s, 0., length as f64 / 32000. + 1e-5).map(|n| (n * 16000.).round() as u64 * 2)
        };
        let start = offset(&span["start"])?;
        let end = offset(&span["end"])?;
        if end <= start || end - start > 30 * 32000 {
            return Err("VIDEO_INPUT".into());
        }
        let size = (end - start) as u32;
        let mut wav = vec![0; 44 + size as usize];
        wav[..4].copy_from_slice(b"RIFF");
        wav[4..8].copy_from_slice(&(36 + size).to_le_bytes());
        wav[8..16].copy_from_slice(b"WAVEfmt ");
        wav[16..20].copy_from_slice(&16u32.to_le_bytes());
        wav[20..24].copy_from_slice(&[1, 0, 1, 0]);
        wav[24..28].copy_from_slice(&16000u32.to_le_bytes());
        wav[28..32].copy_from_slice(&32000u32.to_le_bytes());
        wav[32..36].copy_from_slice(&[2, 0, 16, 0]);
        wav[36..40].copy_from_slice(b"data");
        wav[40..44].copy_from_slice(&size.to_le_bytes());
        input.seek(SeekFrom::Start(start)).map_err(err)?;
        input.read_exact(&mut wav[44..]).map_err(err)?;
        Ok(json!(format!(
            "data:audio/wav;base64,{}",
            BASE64.encode(wav)
        )))
    }
    async fn voices(&self, root: &Path, b: &Value) -> Reply {
        let i = position(&b["i"])?;
        let file = format!("{i}.pcm");
        let path = self.path(&file);
        let cache = if b["key"].is_null() {
            None
        } else {
            Some(
                root.join("cache/video")
                    .join(format!("{}.pcm", key(&b["key"])?)),
            )
        };
        if let Some(audio) = b["audio"].as_str() {
            let content = audio.split_once(',').map(|(_, data)| data).unwrap_or(audio);
            fs::write(self.path("speech"), BASE64.decode(content).map_err(err)?).map_err(err)?;
            let rate = number(&b["rate"], 0.5, 2.)?;
            let mut command = args(&["-i", "speech"]);
            if rate != 1. {
                command.extend(args(&["-af", &format!("atempo={rate}")]));
            }
            command.extend(pcm(24000));
            command.push(file);
            self.ffmpeg(command).await?;
            if let Some(cached) = cache {
                let _ = fs::create_dir_all(cached.parent().unwrap())
                    .and_then(|_| fs::hard_link(&path, cached));
            }
        } else if !cache.is_some_and(|p| {
            fs::hard_link(&p, &path)
                .or_else(|_| fs::copy(p, &path).map(|_| ()))
                .is_ok()
        }) {
            return Ok(Value::Null);
        }
        Ok(json!(path.metadata().map_err(err)?.len() as f64 / 48000.))
    }
    async fn sync(&self, b: &Value) -> Reply {
        let i = position(&b["i"])?;
        let start = b["start"]
            .as_u64()
            .filter(|t| *t <= 48000 * 86400 * 30u64)
            .ok_or("VIDEO_INPUT")?;
        let speed = number(&b["speed"], 1., 4.)?;
        let mut name = format!("{i}.pcm");
        if speed > 1. {
            let mut command = pcm(24000);
            command.extend(args(&["-i", &name, "-af", &format!("atempo={speed}")]));
            command.extend(pcm(24000));
            name = "timed.pcm".into();
            command.push(name.clone());
            self.ffmpeg(command).await?;
        }
        let mut input = File::open(self.path(&name)).map_err(err)?;
        let mut output = File::options()
            .write(true)
            .create(true)
            .truncate(i == 0)
            .open(self.path("dub.pcm"))
            .map_err(err)?;
        output.seek(SeekFrom::Start(start)).map_err(err)?;
        Ok(json!(
            start + io::copy(&mut input, &mut output).map_err(err)?
        ))
    }
    fn frame(&self, at: &Value) -> Result<Vec<String>, String> {
        let mut command = vec![];
        if !at.is_null() {
            command.extend(args(&["-ss", &number(at, 0., 1e9)?.to_string()]))
        }
        command.extend(args(&[
            "-i",
            &self.source.to_string_lossy(),
            "-map",
            "0:v:0",
            "-frames:v",
            "1",
        ]));
        Ok(command)
    }
    fn subtitles(&self, b: &Value) -> Result<String, String> {
        let justify = match b["align"].as_str() {
            Some("left") => 1,
            Some("right") => 3,
            _ => 2,
        };
        fs::write(
            self.path("captions.ass"),
            b["captions"].as_str().ok_or("VIDEO_INPUT")?,
        )
        .map_err(err)?;
        Ok(format!(
            "subtitles=captions.ass:force_style=Justify={justify}"
        ))
    }
    async fn preview(&self, b: &Value) -> Reply {
        let mut command = self.frame(&b["at"])?;
        command.extend(args(&[
            "-vf",
            &self.subtitles(b)?,
            "-update",
            "1",
            "preview.png",
        ]));
        let log = self.ffmpeg(command).await?;
        let mut fonts = vec![];
        for line in log.lines().filter(|line| line.contains("fontselect:")) {
            let name = line
                .rsplit("->")
                .next()
                .unwrap()
                .trim()
                .rsplit(['/', '\\'])
                .next()
                .unwrap();
            if !fonts.contains(&name) {
                fonts.push(name)
            }
        }
        let image = BASE64.encode(fs::read(self.path("preview.png")).map_err(err)?);
        Ok(json!({"image":format!("data:image/png;base64,{image}"),"fonts":fonts}))
    }
    async fn render(&self, app: &AppHandle, b: &Value) -> Reply {
        let ext = match b["container"].as_str() {
            Some("MP4") => "mp4",
            Some("MOV") => "mov",
            Some("MKV") => "mkv",
            _ => return Err("VIDEO_INPUT".into()),
        };
        let name = b["name"].as_str().ok_or("VIDEO_WRITE")?;
        let mut destination = None;
        let dir = if b["folder"].is_null() {
            let Some(path) = app
                .dialog()
                .file()
                .set_file_name(name)
                .add_filter("Video", &[ext])
                .blocking_save_file()
                .and_then(|p| p.into_path().ok())
            else {
                return Ok(Value::Null);
            };
            if path.extension().and_then(|s| s.to_str()) != Some(ext) || path == self.source {
                return Err("VIDEO_SAME_PATH".into());
            }
            let parent = path.parent().ok_or("VIDEO_FOLDER")?.to_owned();
            destination = Some(path);
            parent
        } else {
            folder(&b["folder"])?
        };
        let scale = number(&b["scale"], 1., 2.)?;
        let duration = number(&b["duration"], 0., 1e9)?;
        let end = number(&b["end"], 0., 1e9)?;
        let dub = b["dub"] == true;
        let has_audio = b["hasAudio"] == true;
        let mut command = args(&["-i", &self.source.to_string_lossy()]);
        let mut video = Vec::new();
        if scale > 1. {
            video.push(format!("setpts={scale}*PTS"))
        }
        if dub {
            command.extend(pcm(24000));
            command.extend(args(&["-i", "dub.pcm"]));
            if duration > 0. && end > duration {
                video.push(format!(
                    "tpad=stop_mode=clone:stop_duration={}",
                    end - duration
                ))
            }
        }
        let soft = b["embed"] == "soft";
        if soft {
            fs::write(
                self.path("captions.srt"),
                b["captions"].as_str().ok_or("VIDEO_INPUT")?,
            )
            .map_err(err)?;
            command.extend(args(&["-i", "captions.srt"]));
        } else if b["embed"] == "hard" {
            video.push(self.subtitles(b)?)
        }
        command.extend(args(&["-map", "0:v:0"]));
        if video.is_empty() && (ext == "mkv" || b["h264"] == true) {
            command.extend(args(&["-c:v", "copy"]))
        } else {
            video.push("pad=ceil(iw/2)*2:ceil(ih/2)*2".into());
            command.extend(args(&[
                "-vf",
                &video.join(","),
                "-c:v",
                "libx264",
                "-pix_fmt",
                "yuv420p",
                "-preset",
                "veryfast",
                "-crf",
                "18",
            ]));
        }
        if dub && (!has_audio || b["music"] != true) {
            command.extend(args(&["-map", "1:a:0"]))
        } else if has_audio {
            let mut audio = vec![];
            if b["noise"] == true {
                audio.push("afftdn".to_string())
            }
            if scale > 1. {
                audio.push(format!("atempo={}", 1. / scale))
            }
            audio.push(format!("volume={}", number(&b["volume"], 0., 100.)? / 100.));
            if dub {
                audio.extend(args(&[
                    "aformat=channel_layouts=stereo",
                    "pan=stereo|c0=0.5*c0-0.5*c1|c1=0.5*c1-0.5*c0",
                ]));
                command.extend(args(&[
                    "-filter_complex",
                    &format!(
                        "[0:a:0]{}[bg];[bg][1:a:0]amix=inputs=2:normalize=0:duration=longest[mix]",
                        audio.join(",")
                    ),
                    "-map",
                    "[mix]",
                ]));
            } else {
                command.extend(args(&["-map", "0:a:0?", "-af", &audio.join(",")]))
            }
        }
        if soft {
            command.extend(args(&[
                "-map",
                if dub { "2:s:0" } else { "1:s:0" },
                "-c:s",
                if ext == "mkv" { "srt" } else { "mov_text" },
            ]))
        }
        let temp = tempfile::Builder::new()
            .prefix(".nola-")
            .suffix(&format!(".{ext}"))
            .tempfile_in(&dir)
            .map_err(err)?
            .into_temp_path();
        command.extend(args(&[
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            &temp.to_string_lossy(),
        ]));
        self.ffmpeg(command).await?;
        if *self.stop.borrow() {
            return Err("VIDEO_CANCELLED".into());
        }
        if temp.metadata().map_err(err)?.len() == 0 {
            return Err("VIDEO_EMPTY_FILE".into());
        }
        if let Some(path) = destination {
            temp.persist_noclobber(&path).map_err(err)?;
            Ok(json!(path))
        } else {
            Ok(json!(publish(&temp, &dir, name, true)?))
        }
    }
}

pub(super) async fn handle(
    app: &AppHandle,
    root: &Path,
    channel: &str,
    a: &Value,
    b: &Value,
) -> Reply {
    if channel == "video:open-task" {
        return open(app, root, a);
    }
    let id = a.as_str().ok_or("VIDEO_INPUT")?;
    if channel == "video:close-task" {
        if let Some(task) = TASKS.lock().map_err(err)?.remove(id) {
            task.stop.send_replace(true);
        }
        return Ok(Value::Null);
    }
    let task = TASKS
        .lock()
        .map_err(err)?
        .get(id)
        .cloned()
        .ok_or("VIDEO_INPUT")?;
    match channel {
        "video:extract" => {
            let mode = b["mode"].as_str().ok_or("VIDEO_INPUT")?;
            task.extract(mode, b["noise"] == true).await
        }
        "video:save-recording" => task.save_recording(root, b).await,
        "video:speaker" => {
            fs::write(task.path("spans.json"), b.to_string()).map_err(err)?;
            let mut cmd =
                crate::engine::command(app, "nola_translator_engine.recognition.speaker")?;
            let result = task.run(cmd.arg(task.work.path())).await?;
            serde_json::from_slice(&result.stdout).map_err(err)
        }
        "video:clip" => task.clip(b),
        "video:voice" => task.voices(root, b).await,
        "video:sync" => task.sync(b).await,
        "video:probe" => {
            let mut command = task.frame(b)?;
            command.extend(args(&["-f", "null", "-"]));
            let log = task.ffmpeg(command).await?;
            static DIMENSIONS: LazyLock<Regex> =
                LazyLock::new(|| Regex::new(r"Video:[^\n]*?\b([1-9]\d*)x([1-9]\d*)\b").unwrap());
            static DURATION: LazyLock<Regex> =
                LazyLock::new(|| Regex::new(r"Duration: ([0-9]+):([0-9]+):([0-9.]+)").unwrap());
            static AUDIO: LazyLock<Regex> =
                LazyLock::new(|| Regex::new(r"Stream #0:[0-9]+[^\n]*Audio:").unwrap());
            let width = DIMENSIONS
                .captures(&log)
                .and_then(|m| {
                    Some((540. * m[1].parse::<f64>().ok()? / m[2].parse::<f64>().ok()?).round())
                })
                .unwrap_or(960.);
            let duration = DURATION
                .captures(&log)
                .and_then(|m| {
                    let h = m[1].parse::<f64>().ok()?;
                    let min = m[2].parse::<f64>().ok()?;
                    let s = m[3].parse::<f64>().ok()?;
                    Some(h * 3600. + min * 60. + s)
                })
                .filter(|duration| duration.is_finite())
                .unwrap_or_default();
            Ok(json!({
                "width": width,
                "duration": duration,
                "hasAudio": AUDIO.is_match(&log),
                "h264": log.contains("Video: h264"),
            }))
        }
        "video:preview" => tokio::time::timeout(Duration::from_secs(180), task.preview(b))
            .await
            .map_err(err)?,
        "video:render" => task.render(app, b).await,
        _ => Err("INVALID_ARGUMENT".into()),
    }
}
