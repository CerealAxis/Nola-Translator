"""llama_server unit tests: all against a fake llama-server, plus one real local HTTP server covering the JSON path."""

from __future__ import annotations

import json
import io
import os
import sys
import threading
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError

import pytest

import nola_translator_engine.translation.llama_server as llama_server
from nola_translator_engine.translation.llama_server import (
    LlamaServerError,
    LlamaServerManager,
    resolve_llama_dir,
)

_MIB = 1024 * 1024


class FakeProcess:
    def __init__(self, *, alive: bool = True, pid: int = 424242) -> None:
        self.returncode = None if alive else 3
        self.pid = pid
        self.terminated = False
        self.waited = 0
        self.stderr = io.StringIO("offloaded 20/20 layers\n")

    def poll(self) -> int | None:
        return self.returncode

    def terminate(self) -> None:
        self.terminated = True
        self.returncode = -15

    def wait(self, timeout: float | None = None) -> int | None:
        self.waited += 1
        return self.returncode


class FakePopen:
    def __init__(self, factory=None) -> None:
        self.calls: list[dict] = []
        self._factory = factory or (lambda _args: FakeProcess())

    def __call__(self, args, **kwargs):
        self.calls.append({"args": list(args), "kwargs": kwargs})
        return self._factory(list(args))


class FakeResponse:
    def __init__(self, body: bytes, *, content_type: str = "audio/wav",
                 content_length: int | None = None) -> None:
        self.body = body
        self.headers = {
            "Content-Type": content_type,
            "Content-Length": str(len(body) if content_length is None else content_length),
        }

    def __enter__(self):
        return self

    def __exit__(self, *_args) -> None:
        return None

    def read(self, amount: int = -1) -> bytes:
        return self.body if amount < 0 else self.body[:amount]


class FakeOpener:
    def __init__(self, result) -> None:
        self.result = result
        self.calls: list[tuple] = []

    def open(self, request, timeout: float):
        self.calls.append((request, timeout))
        if isinstance(self.result, Exception):
            raise self.result
        return self.result


def install_fake_opener(monkeypatch, result):
    opener = FakeOpener(result)
    handlers: list = []

    def fake_build_opener(*items):
        handlers.extend(items)
        return opener

    monkeypatch.setattr(llama_server, "build_opener", fake_build_opener)
    return opener, handlers


def wav_bytes(*, channels: int = 1, sample_width: int = 2,
              sample_rate: int = 24_000, frames: int = 240) -> bytes:
    output = io.BytesIO()
    with wave.open(output, "wb") as target:
        target.setnchannels(channels)
        target.setsampwidth(sample_width)
        target.setframerate(sample_rate)
        target.writeframes(b"\0" * frames * channels * sample_width)
    return output.getvalue()


def ready_manager(port: int = 1) -> LlamaServerManager:
    manager = LlamaServerManager()
    manager._ready = True
    manager._port = port
    manager._process = FakeProcess()
    return manager


def scripted(values):
    iterator = iter(values)

    def next_value():
        return next(iterator, 0)

    return next_value


def scripted_health(values, log: list[str] | None = None):
    iterator = iter(values)

    def health(url: str, timeout: float) -> int:
        if log is not None:
            log.append(url)
        threading.Event().wait(0.01)
        return next(iterator, 0)

    return health


def make_manager(tmp_path, popen, *, health=None, vram=None, sleep=None):
    llama_dir = tmp_path / "llama"
    llama_dir.mkdir(exist_ok=True)
    (llama_dir / "llama-server.exe").write_bytes(b"MZ")
    gguf = tmp_path / "Hy-MT2.gguf"
    gguf.write_bytes(b"GGUF")

    sleeps: list[float] = []

    async def fake_sleep(seconds: float) -> None:
        sleeps.append(seconds)

    manager = LlamaServerManager(
        llama_dir,
        gguf,
        popen=popen,
        health_get=health,
        vram_delta_fn=vram,
        sleep=sleep or fake_sleep,
    )
    return manager, llama_dir, sleeps


async def test_start_gpu_becomes_ready_with_cuda_device(tmp_path) -> None:
    popen = FakePopen()
    health_log: list[str] = []
    manager, llama_dir, sleeps = make_manager(
        tmp_path,
        popen,
        health=scripted_health([0, 0, 200], health_log),
        vram=scripted([0, 900 * _MIB]),
    )
    assert manager.ready is False and manager.device is None

    device = await manager.start(timeout_s=5)

    assert device == "cuda"
    assert manager.ready is True and manager.device == "cuda"
    assert len(popen.calls) == 1
    args = popen.calls[0]["args"]
    assert args[args.index("--host") + 1] == "127.0.0.1"
    assert args[args.index("-ngl") + 1] == "auto"
    assert "--jinja" in args
    assert "--no-warmup" in args
    assert args[args.index("-c") + 1] == "2048"
    assert args[args.index("-np") + 1] == "1"
    assert args[args.index("-b") + 1] == "128"
    assert 1 <= int(args[args.index("-t") + 1]) <= (os.cpu_count() or 2)
    assert popen.calls[0]["kwargs"]["cwd"] == str(llama_dir)
    assert health_log and all(url.startswith("http://127.0.0.1:") for url in health_log)
    assert sleeps == [0.25, 0.25]


async def test_gpu_early_exit_retries_with_cpu(tmp_path) -> None:
    processes: list[FakeProcess] = []

    def factory(_args):
        process = FakeProcess(alive=bool(processes))  # The first process is already dead; the retry stays alive.
        if not processes:
            process.stderr = io.StringIO("CUDA error: failed to allocate\n")
        processes.append(process)
        return process

    popen = FakePopen(factory)
    manager, _llama_dir, _sleeps = make_manager(
        tmp_path,
        popen,
        health=scripted_health([200]),
        vram=scripted([0]),
    )

    device = await manager.start(timeout_s=5)

    assert device == "cpu"
    assert len(popen.calls) == 2
    assert popen.calls[1]["args"][popen.calls[1]["args"].index("-ngl") + 1] == "0"
    assert processes[0].waited >= 1


async def test_gpu_health_timeout_then_cpu_failure_raises(tmp_path) -> None:
    processes: list[FakeProcess] = []
    popen = FakePopen(lambda _args: processes.append(FakeProcess()) or processes[-1])
    health_log: list[str] = []
    manager, _llama_dir, _sleeps = make_manager(
        tmp_path,
        popen,
        health=scripted_health([0], health_log),
        vram=scripted([0]),
    )

    with pytest.raises(LlamaServerError) as info:
        await manager.start(timeout_s=0)

    message = str(info.value)
    assert "ngl=auto" in message and "健康检查超时" in message
    assert len(popen.calls) == 1
    assert all(process.terminated for process in processes)
    assert manager.ready is False and manager.device is None
    assert len(health_log) == 1


async def test_silent_cpu_fallback_reports_cpu_device(tmp_path) -> None:
    process = FakeProcess()
    process.stderr = io.StringIO("offloaded 0/20 layers\n")
    popen = FakePopen(lambda _args: process)
    manager, _llama_dir, _sleeps = make_manager(
        tmp_path,
        popen,
        health=scripted_health([200]),
        vram=scripted([0, 1 * _MIB]),
    )

    device = await manager.start(timeout_s=5)

    assert device == "cpu"
    assert manager.ready is True
    assert len(popen.calls) == 1


async def test_auto_layers_work_without_cuda(tmp_path) -> None:
    process = FakeProcess()
    process.stderr = io.StringIO()
    popen = FakePopen(lambda _args: process)
    manager, _llama_dir, _sleeps = make_manager(
        tmp_path, popen, health=scripted_health([200]), vram=lambda: None
    )

    assert await manager.start(timeout_s=5) == "unknown"
    assert popen.calls[0]["args"][popen.calls[0]["args"].index("-ngl") + 1] == "auto"


async def test_start_is_idempotent(tmp_path) -> None:
    popen = FakePopen()
    manager, _llama_dir, _sleeps = make_manager(
        tmp_path,
        popen,
        health=scripted_health([200]),
        vram=scripted([0, 900 * _MIB]),
    )

    first = await manager.start(timeout_s=5)
    second = await manager.start(timeout_s=5)

    assert first == second == "cuda"
    assert len(popen.calls) == 1


async def test_stop_terminates_and_is_idempotent(tmp_path) -> None:
    process = FakeProcess()
    popen = FakePopen(lambda _args: process)
    manager, _llama_dir, _sleeps = make_manager(
        tmp_path,
        popen,
        health=scripted_health([200]),
        vram=scripted([0, 900 * _MIB]),
    )
    await manager.start(timeout_s=5)

    await manager.stop()

    assert process.terminated is True and process.waited >= 1
    assert manager.ready is False and manager.device is None
    with pytest.raises(LlamaServerError):
        manager.chat_sync([{"role": "user", "content": "hi"}])

    await manager.stop()


async def test_stop_before_start_is_noop(tmp_path) -> None:
    popen = FakePopen()
    manager, _llama_dir, _sleeps = make_manager(tmp_path, popen, vram=scripted([0]))
    await manager.stop()
    assert popen.calls == []


def _server_factory(captured: dict, fail_chat: list[bool], servers: list):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args) -> None:
            return None

        def do_GET(self) -> None:
            body = b"ok"
            self.send_response(200 if self.path == "/health" else 404)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self) -> None:
            length = int(self.headers.get("Content-Length") or 0)
            captured["payload"] = json.loads(self.rfile.read(length).decode("utf-8"))
            if fail_chat[0]:
                body = b""
                self.send_response(500)
            else:
                body = json.dumps(
                    {"choices": [{"message": {"content": "  你好，世界。 "}}]}
                ).encode("utf-8")
                self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    def factory(args: list[str]) -> FakeProcess:
        port = int(args[args.index("--port") + 1])
        server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        servers.append(server)
        return FakeProcess()

    return factory


def _shutdown(servers: list) -> None:
    for server in servers:
        server.shutdown()
        server.server_close()


def _tts_server(captured: dict, output: bytes):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args) -> None:
            return None

        def do_GET(self) -> None:
            captured.setdefault("paths", []).append(self.path)
            payload = (
                {"data": [{"architecture": {"output_modalities": ["text", "audio"]}}]}
                if self.path == "/v1/models"
                else {"voices": ["af_heart", {"id": "bf_emma"}, "af_heart"]}
            )
            body = json.dumps(payload).encode("utf-8")
            self.send_response(200 if self.path in ("/v1/models", "/props") else 404)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self) -> None:
            captured.setdefault("paths", []).append(self.path)
            length = int(self.headers.get("Content-Length") or 0)
            captured.setdefault("payloads", []).append(
                json.loads(self.rfile.read(length).decode("utf-8"))
            )
            self.send_response(200 if self.path == "/v1/audio/speech" else 404)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Length", str(len(output)))
            self.end_headers()
            self.wfile.write(output)

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def test_loopback_models_and_tts_bypass_system_proxy(monkeypatch) -> None:
    import urllib.request

    captured: dict = {}
    expected = wav_bytes()
    server = _tts_server(captured, expected)
    monkeypatch.setattr(urllib.request, "getproxies", lambda: {"http": "http://127.0.0.1:1"})
    monkeypatch.setattr(urllib.request, "proxy_bypass", lambda _host: False)
    monkeypatch.setattr(urllib.request, "_opener", None)
    manager = ready_manager(server.server_port)
    manager.model_alias = "qwen3-tts"
    try:
        manager.require_output_modality_sync("audio")
        assert manager.tts_voices_sync() == ["af_heart", "bf_emma"]
        result = manager.tts_sync(
            "Hello",
            language="ZH-CN",
            conditioning={"kind": "reference-audio", "transcript": "Reference"},
            reference_audio="data:audio/wav;base64,QUJD",
            controls={"seed": 42, "emotion": None, "instruct": ""},
        )
        manager.model_alias = None
        assert manager.tts_sync("World") == expected
    finally:
        _shutdown([server])

    assert result == expected
    assert captured["paths"] == ["/v1/models", "/props", "/v1/audio/speech", "/v1/audio/speech"]
    assert captured["payloads"] == [
        {
            "model": "qwen3-tts",
            "input": "Hello",
            "response_format": "wav",
            "lang": "zh",
            "speaker_ref_b64": "QUJD",
            "speaker_ref_text": "Reference",
            "seed": 42,
        },
        {
            "model": "local",
            "input": "World",
            "response_format": "wav",
            "lang": "auto",
        },
    ]


@pytest.mark.parametrize("modalities,supported", [(["text", "AUDIO"], True), (["text"], False)])
def test_output_modality_probe_uses_models_endpoint(monkeypatch, modalities, supported) -> None:
    response = FakeResponse(json.dumps({
        "data": [{"architecture": {"output_modalities": modalities}}],
    }).encode("utf-8"), content_type="application/json")
    opener, handlers = install_fake_opener(monkeypatch, response)
    manager = ready_manager()

    if supported:
        manager.require_output_modality_sync("audio")
    else:
        with pytest.raises(LlamaServerError, match="不支持 audio"):
            manager.require_output_modality_sync("audio")

    assert opener.calls[0][0].full_url == "http://127.0.0.1:1/v1/models"
    assert handlers[0].proxies == {}


def test_tts_rejects_unsupported_conditioning_and_controls() -> None:
    manager = ready_manager()
    with pytest.raises(ValueError, match="conditioning"):
        manager.tts_sync("Hello", conditioning={"kind": "preset", "voiceId": "voice"})
    with pytest.raises(ValueError, match="conditioning"):
        manager.tts_sync("Hello", conditioning={})
    with pytest.raises(ValueError, match="speed"):
        manager.tts_sync("Hello", controls={"speed": 1.25})
    with pytest.raises(ValueError, match="需要 reference_audio"):
        manager.tts_sync("Hello", conditioning={"kind": "reference-audio"})


def test_kokoro_tts_maps_voice_speed_and_region_language(monkeypatch) -> None:
    expected = wav_bytes()
    opener, _handlers = install_fake_opener(monkeypatch, FakeResponse(expected))
    manager = ready_manager()
    manager.model_alias = "tts-kokoro-llama-f32"

    result = manager.tts_sync(
        "Hello",
        language="EN_gb",
        conditioning={"kind": "preset", "voiceId": "bf_emma"},
        voice="bf_emma",
        controls={"speed": 1.25, "seed": 7},
    )

    assert result == expected
    request = opener.calls[0][0]
    assert json.loads(request.data) == {
        "model": "tts-kokoro-llama-f32",
        "input": "Hello",
        "response_format": "wav",
        "lang": "en-gb",
        "voice": "bf_emma",
        "seed": 7,
        "speed": 1.25,
    }


def test_kokoro_tts_uses_voice_language_default_and_rejects_reference_audio(monkeypatch) -> None:
    opener, _handlers = install_fake_opener(monkeypatch, FakeResponse(wav_bytes()))
    manager = ready_manager()
    manager.model_alias = "tts-kokoro-llama-f32"

    manager.tts_sync("Hello", language="auto")
    assert "lang" not in json.loads(opener.calls[0][0].data)
    with pytest.raises(ValueError, match="不支持 reference audio"):
        manager.tts_sync("Hello", reference_audio="AAAA")
    with pytest.raises(ValueError, match="en-US 或 en-GB"):
        manager.tts_sync("Hello", language="zh")
    with pytest.raises(ValueError, match="speed"):
        manager.tts_sync("Hello", controls={"speed": 0})


@pytest.mark.parametrize(
    "case,match",
    [
        ("http", "HTTP 500"),
        ("mime", "响应类型无效"),
        ("pcm", "PCM16"),
        ("truncated", "截断"),
        ("oversized", "32 MiB"),
    ],
)
def test_tts_rejects_http_and_wav_failures(monkeypatch, case, match) -> None:
    failures = {
        "http": HTTPError("http://127.0.0.1:1", 500, "error", {}, None),
        "mime": FakeResponse(wav_bytes(), content_type="application/json"),
        "pcm": FakeResponse(wav_bytes(sample_width=1)),
        "truncated": FakeResponse(wav_bytes()[:-1]),
        "oversized": FakeResponse(wav_bytes(), content_length=32 * 1024 * 1024 + 1),
    }
    failure = failures[case]
    install_fake_opener(monkeypatch, failure)
    with pytest.raises(LlamaServerError, match=match):
        ready_manager().tts_sync("Hello")


@pytest.mark.parametrize(
    "case,match",
    [
        ("channels", "单声道或双声道"),
        ("sample-rate", "采样率"),
        ("empty", "没有音频帧"),
        ("duration", "超过 5 分钟"),
    ],
)
def test_tts_rejects_invalid_wav_limits(monkeypatch, case, match) -> None:
    audio = {
        "channels": lambda: wav_bytes(channels=3),
        "sample-rate": lambda: wav_bytes(sample_rate=7_999),
        "empty": lambda: wav_bytes(frames=0),
        "duration": lambda: wav_bytes(sample_rate=8_000, frames=8_000 * 300 + 1),
    }[case]()
    install_fake_opener(monkeypatch, FakeResponse(audio))
    with pytest.raises(LlamaServerError, match=match):
        ready_manager().tts_sync("Hello")


def test_loopback_health_and_chat_bypass_system_proxy(monkeypatch) -> None:
    import urllib.request
    from nola_translator_engine.translation.llama_server import _default_health_get, _post_chat

    captured, servers = {}, []
    _server_factory(captured, [False], servers)(["--port", "0"])
    monkeypatch.setattr(urllib.request, "getproxies", lambda: {"http": "http://127.0.0.1:1"})
    monkeypatch.setattr(urllib.request, "proxy_bypass", lambda _host: False)
    monkeypatch.setattr(urllib.request, "_opener", None)
    url = f"http://127.0.0.1:{servers[0].server_port}"
    try:
        assert _default_health_get(url + "/health", 1) == 200
        result = _post_chat(url + "/v1/chat/completions", {"messages": []}, 1)
        assert result["choices"][0]["message"]["content"].strip() == "你好，世界。"
        assert captured["payload"] == {"messages": []}
    finally:
        _shutdown(servers)


async def test_chat_sync_parses_content_from_real_server(tmp_path) -> None:
    captured: dict = {}
    servers: list = []
    popen = FakePopen(_server_factory(captured, [False], servers))
    manager, _llama_dir, _sleeps = make_manager(
        tmp_path, popen, vram=scripted([0, 900 * _MIB])
    )
    try:
        await manager.start(timeout_s=5)
        content = manager.chat_sync([{"role": "user", "content": "Hello"}],
            chat_template_kwargs={"enable_thinking": False}, max_tokens=1024)
        assert content == "你好，世界。"
        payload = captured["payload"]
        assert payload["temperature"] == 0
        assert payload["stream"] is False
        assert payload["messages"] == [{"role": "user", "content": "Hello"}]
        assert payload["chat_template_kwargs"] == {"enable_thinking": False}
        assert payload["max_tokens"] == 1024
    finally:
        _shutdown(servers)


async def test_chat_sync_non_2xx_raises(tmp_path) -> None:
    captured: dict = {}
    servers: list = []
    popen = FakePopen(_server_factory(captured, [True], servers))
    manager, _llama_dir, _sleeps = make_manager(
        tmp_path, popen, vram=scripted([0, 900 * _MIB])
    )
    try:
        await manager.start(timeout_s=5)
        with pytest.raises(LlamaServerError):
            manager.chat_sync([{"role": "user", "content": "Hello"}])
    finally:
        _shutdown(servers)


async def test_chat_sync_rejects_truncated_translation(tmp_path, monkeypatch):
    from nola_translator_engine.translation import llama_server
    manager, _, _ = make_manager(tmp_path, FakePopen(), health=scripted_health([200]))
    await manager.start()
    monkeypatch.setattr(llama_server, '_post_chat', lambda *_args: {
        'choices': [{'message': {'content': 'partial'}, 'finish_reason': 'length'}],
    })
    try:
        with pytest.raises(LlamaServerError, match='输出上限'):
            manager.chat_sync([{'role': 'user', 'content': 'Hello'}], max_tokens=1024)
    finally:
        await manager.stop()


async def test_official_hymt2_7b_template_reaches_server_and_renders_training_tokens(tmp_path):
    from jinja2 import Template
    from nola_translator_engine.translation.hymt2 import HYMT2_7B_CHAT_TEMPLATE
    rendered = Template(HYMT2_7B_CHAT_TEMPLATE).render(messages=[{'role': 'user', 'content': 'Hello'}])
    assert rendered == '<|startoftext|>Hello<|extra_0|>'
    popen = FakePopen()
    manager, _, _ = make_manager(tmp_path, popen, health=scripted_health([200]))
    manager.chat_template = HYMT2_7B_CHAT_TEMPLATE
    try:
        await manager.start()
        args = popen.calls[0]['args']
        assert args[args.index('--chat-template') + 1] == HYMT2_7B_CHAT_TEMPLATE
    finally:
        await manager.stop()


async def test_missing_exe_raises_with_path_context(tmp_path) -> None:
    llama_dir = tmp_path / "empty"
    llama_dir.mkdir()
    gguf = tmp_path / "model.gguf"
    gguf.write_bytes(b"GGUF")
    popen = FakePopen()
    manager = LlamaServerManager(llama_dir, gguf, popen=popen, sleep=_noop_sleep)

    with pytest.raises(LlamaServerError) as info:
        await manager.start()

    assert "llama-server.exe" in str(info.value)
    assert str(llama_dir) in str(info.value)
    assert popen.calls == []


async def test_inventory_memory_changes_do_not_restart_resident_server(tmp_path) -> None:
    from dataclasses import replace
    from nola_translator_engine.compute import ComputeDevice, ComputeOptions

    popen = FakePopen()
    manager, _, _ = make_manager(tmp_path, popen, health=scripted_health([200]))
    device = ComputeDevice('gpu', 'GPU', 'cuda', llamaDevice='CUDA0', freeMemoryMb=8000)
    manager.configure_compute(device, ComputeOptions())
    await manager.start()
    manager.configure_compute(replace(device, freeMemoryMb=3000, score=500), ComputeOptions())
    await manager.start()
    assert len(popen.calls) == 1


async def _noop_sleep(seconds: float) -> None:
    return None


def test_resolve_llama_dir_env_precedence(monkeypatch, tmp_path) -> None:
    custom = tmp_path / "custom-llama"
    custom.mkdir()
    monkeypatch.setenv("NOLA_TRANSLATOR_LLAMA_DIR", str(custom))
    assert resolve_llama_dir() == custom


def test_resolve_llama_dir_dev_fallback(monkeypatch, tmp_path) -> None:
    monkeypatch.setenv("NOLA_TRANSLATOR_LLAMA_DIR", "   ")
    import nola_translator_engine.translation.llama_server as llama_server

    project = tmp_path / "project"
    source = project / "engine" / "nola_translator_engine" / "translation" / "llama_server.py"
    monkeypatch.setattr(llama_server, "__file__", str(source))
    monkeypatch.setattr(sys, "frozen", False, raising=False)
    vendor = project / "vendor" / "llama"
    assert resolve_llama_dir() is None
    vendor.mkdir(parents=True)
    assert resolve_llama_dir() == vendor


def test_resolve_llama_dir_packaged(monkeypatch, tmp_path) -> None:
    monkeypatch.delenv("NOLA_TRANSLATOR_LLAMA_DIR", raising=False)
    resources = tmp_path / "resources"
    engine_dir = resources / "engine"
    engine_dir.mkdir(parents=True)
    exe = engine_dir / "NolaTranslatorEngine.exe"
    exe.write_bytes(b"MZ")
    monkeypatch.setattr(sys, "frozen", True, raising=False)
    monkeypatch.setattr(sys, "executable", str(exe))
    assert resolve_llama_dir() == resources / "llama"

async def test_openvino_passes_native_device_to_child(tmp_path):
    from nola_translator_engine.compute import ComputeDevice, ComputeOptions
    popen = FakePopen()
    manager, _, _ = make_manager(tmp_path, popen, health=scripted_health([200]))
    manager.configure_compute(ComputeDevice("ov", "Intel GPU", "openvino", llamaDevice="OPENVINO1", llamaDeviceNative="GPU.0"), ComputeOptions())
    assert await manager.start(timeout_s=5) == "Intel GPU"
    assert popen.calls[0]["kwargs"]["env"]["GGML_OPENVINO_DEVICE"] == "GPU.0"
    assert popen.calls[0]["args"][popen.calls[0]["args"].index("--device") + 1] == "OPENVINO1"



async def test_parallel_slots_preserve_each_requests_context_budget(tmp_path, monkeypatch):
    popen = FakePopen()
    manager, _, _ = make_manager(tmp_path, popen, health=lambda *_args, **_kwargs: 200)
    manager.configure_parallel(17)
    assert manager.parallel_requests == 17
    manager.parallel_requests = 1
    manager.configure_parallel(5)
    await manager.start()
    args = popen.calls[0]["args"]
    assert args[args.index("-np") + 1] == "5"
    assert int(args[args.index("-c") + 1]) == manager._compute.contextSize * 5
    active, peak = 0, 0
    lock = threading.Lock()
    def chat(messages, **kwargs):
        nonlocal active, peak
        with lock:
            active += 1
            peak = max(peak, active)
        threading.Event().wait(0.02)
        with lock:
            active -= 1
        return messages[0]["content"]
    monkeypatch.setattr(manager, "_chat_locked", chat)
    try:
        messages = [[{"role": "user", "content": str(index)}] for index in range(5)]
        assert manager.chat_batch_sync(messages) == [str(index) for index in range(5)]
        assert peak > 1
    finally:
        await manager.stop()
