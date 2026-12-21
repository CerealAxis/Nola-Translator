"""PulseAudio-compatible streams on Linux and CoreAudio streams on macOS."""

from __future__ import annotations

import json
import os
import subprocess
import sys
from contextlib import suppress
from hashlib import blake2s
from pathlib import Path
from threading import Thread
from typing import Callable

from .device_types import AudioDeviceRecord, AudioDeviceUnavailableError, DeviceKind


def _identifier(kind: DeviceKind, endpoint: str) -> str:
    digest = blake2s(endpoint.encode(), digest_size=10).hexdigest()
    return f"{sys.platform}:{kind}:{digest}"


def _query(*argv: str):
    try:
        return json.loads(subprocess.check_output(argv, timeout=4, stderr=subprocess.DEVNULL))
    except (subprocess.SubprocessError, ValueError) as exc:
        raise OSError(f"Could not query {argv[0]}") from exc


def _mac_helper() -> Path:
    packaged = Path(__file__).with_name("nola-mac-capture")
    if packaged.is_file():
        return packaged
    return (packaged.parents[2] / "dist/NolaPythonEngine/lib/python3.12/site-packages"
            / "nola_translator_engine/audio/nola-mac-capture")


def _pulse_devices() -> list[AudioDeviceRecord]:
    info = _query("pactl", "--format=json", "info")
    devices = []
    for kind, group, default in (
        ("systemOutput", "sinks", info.get("default_sink_name")),
        ("microphone", "sources", info.get("default_source_name")),
    ):
        for entry in _query("pactl", "--format=json", "list", group):
            name = entry["name"]
            if kind == "microphone" and name.endswith(".monitor"):
                continue
            label = {"nola_virtual_output": "Nola Virtual Output",
                     "nola_virtual_microphone": "Nola Virtual Microphone"}.get(name)
            devices.append(AudioDeviceRecord(
                _identifier(kind, name), int(entry["index"]), label or entry.get("description") or name,
                kind, name == default, 48000, 2 if kind == "systemOutput" else 1, name,
            ))
    return devices


def _coreaudio_devices() -> list[AudioDeviceRecord]:
    import sounddevice as sd

    devices = []
    for index, entry in enumerate(sd.query_devices()):
        name = entry["name"]
        for kind, channels, default in (
            ("systemOutput", entry["max_output_channels"], sd.default.device[1]),
            ("microphone", entry["max_input_channels"], sd.default.device[0]),
        ):
            if channels:
                devices.append(AudioDeviceRecord(
                    _identifier(kind, name), index, name, kind, index == default,
                    round(entry["default_samplerate"]), min(2, channels), name,
                ))
    return devices


def list_devices() -> list[AudioDeviceRecord]:
    try:
        devices = _coreaudio_devices() if sys.platform == "darwin" else _pulse_devices()
    except OSError:
        # Headless sessions can still run file translation without an audio server.
        return []
    return sorted(devices, key=lambda d: (d.kind != "systemOutput", not d.is_default, d.name.casefold()))


def applications() -> dict[int, tuple[str, int, bool]]:
    """Return application name, creation stamp and activity, keyed by process ID."""
    if sys.platform == "darwin":
        return {row["pid"]: (row["name"], row["started"], False)
                for row in _query(str(_mac_helper()), "--list")}
    found = {}
    for stream in _query("pactl", "--format=json", "list", "sink-inputs"):
        props = stream.get("properties", {})
        try:
            pid = int(props.get("application.process.id", ""))
            if pid <= 0 or pid in (os.getpid(), os.getppid()):
                continue
            # Field 22 follows a parenthesized command which may itself contain spaces.
            stat = Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()
            started = int(stat[19])
        except (OSError, ValueError, IndexError):
            continue
        name = props.get("application.process.binary") or props.get("application.name")
        if name and name not in ("pacat", "paplay"):
            found[pid] = (str(name)[:255], started, not stream.get("corked", False))
    return found


def _pulse_application(pid: int) -> tuple[int, str]:
    streams = _query("pactl", "--format=json", "list", "sink-inputs")
    for stream in sorted(streams, key=lambda s: bool(s.get("corked"))):
        if str(stream.get("properties", {}).get("application.process.id")) == str(pid):
            sinks = _query("pactl", "--format=json", "list", "sinks")
            for sink in sinks:
                if sink["index"] == stream["sink"]:
                    return stream["index"], sink["name"] + ".monitor"
    raise AudioDeviceUnavailableError("process_exited")


def application_device(pid: int) -> AudioDeviceRecord:
    if sys.platform == "darwin":
        endpoint = f"application:{pid}"
        index = pid
    else:
        index, endpoint = _pulse_application(pid)
    return AudioDeviceRecord(f"application:{pid}", index, str(pid), "systemOutput", False, 48000, 1, endpoint)


def capture_device(device: AudioDeviceRecord) -> AudioDeviceRecord:
    if sys.platform != "darwin" or device.kind == "microphone" or device.device_id.startswith("application:"):
        return device
    if device.name.casefold().startswith("blackhole"):
        for candidate in list_devices():
            if candidate.kind == "microphone" and candidate.name == device.name:
                return candidate
        raise AudioDeviceUnavailableError(device.device_id)
    # ScreenCaptureKit captures the system mix, never a particular physical output.
    if not device.is_default or not _mac_helper().is_file():
        raise AudioDeviceUnavailableError(device.device_id)
    return AudioDeviceRecord(device.device_id, -1, device.name, device.kind, True, 48000, 1, "system")


def _pulse_command(device: AudioDeviceRecord, playback: bool) -> list[str]:
    source = device.endpoint
    args = ["pacat" if playback else "parec", "--raw", "--format=float32le",
            f"--rate={device.sample_rate}", f"--channels={device.channels}", "--latency-msec=40",
            "--client-name=Nola Translator"]
    if device.device_id.startswith("application:"):
        args.append(f"--monitor-stream={device.backend_index}")
    elif device.kind == "systemOutput" and not playback:
        source += ".monitor"
    return [*args, f"--device={source}"]


class _PipeStream:
    """Use one worker per stream to keep pipe I/O outside the recognition event loop."""

    def __init__(self, command: list[str], transfer: Callable) -> None:
        self.command = command
        self.transfer = transfer
        self.process = None
        self.worker = None

    def start_stream(self) -> None:
        playback = self.command[0] == "pacat"
        self.process = subprocess.Popen(
            self.command, stdin=subprocess.PIPE if playback else subprocess.DEVNULL,
            stdout=subprocess.DEVNULL if playback else subprocess.PIPE,
            stderr=subprocess.DEVNULL,
        )
        pipe = self.process.stdin if playback else self.process.stdout

        def run():
            with pipe, suppress(OSError):
                self.transfer(pipe)

        self.worker = Thread(target=run, daemon=True, name="nola-audio")
        self.worker.start()

    def stop_stream(self) -> None:
        process, self.process = self.process, None
        if process is None:
            return
        process.terminate()
        try:
            process.wait(timeout=1)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
        self.worker.join(timeout=1)

    close = stop_stream

    def is_active(self) -> bool:
        return self.process is not None and self.process.poll() is None and self.worker.is_alive()


class _CoreAudioStream:
    def __init__(self, stream) -> None:
        self.stream = stream

    def start_stream(self) -> None:
        self.stream.start()

    def stop_stream(self) -> None:
        self.stream.abort()

    def is_active(self) -> bool:
        return self.stream.active

    def close(self) -> None:
        self.stream.close()


def input_stream(device: AudioDeviceRecord, receive: Callable[[bytes, bool], None]):
    if sys.platform == "darwin":
        if device.kind == "microphone":
            import sounddevice as sd
            return _CoreAudioStream(sd.RawInputStream(
                device=device.backend_index, samplerate=device.sample_rate, channels=device.channels,
                dtype="float32", blocksize=device.sample_rate // 50,
                callback=lambda data, _frames, _timing, status: receive(bytes(data), status.input_overflow),
            ))
        command = [str(_mac_helper()), device.endpoint, str(os.getppid())]
    else:
        command = _pulse_command(device, False)

    def read(pipe):
        size = device.sample_rate // 50 * device.channels * 4
        while data := pipe.read(size):
            if len(data) % (4 * device.channels) == 0:
                receive(data, False)

    return _PipeStream(command, read)


def output_stream(device: AudioDeviceRecord, render: Callable):
    if sys.platform == "darwin":
        import sounddevice as sd

        def write(data, frames, timing, _status):
            data[:] = render(None, frames, {"current_time": timing.currentTime,
                                            "output_buffer_dac_time": timing.outputBufferDacTime}, 0)[0]

        return _CoreAudioStream(sd.RawOutputStream(
            device=device.backend_index, samplerate=device.sample_rate, channels=device.channels,
            dtype="float32", blocksize=device.sample_rate // 100, callback=write,
        ))

    def send(pipe):
        timing = {"current_time": 0, "output_buffer_dac_time": 0.04}
        while True:
            pipe.write(render(None, device.sample_rate // 100, timing, 0)[0])
            pipe.flush()

    return _PipeStream(_pulse_command(device, True), send)
