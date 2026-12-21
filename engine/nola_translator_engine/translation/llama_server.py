"""llama.cpp llama-server process lifecycle: start, readiness polling, device detection, OpenAI-compatible calls."""

from __future__ import annotations
from collections import deque
import re
import threading
from ..compute import LLAMA_EXECUTABLE, ComputeDevice, ComputeOptions, cpu_threads, model_memory_mb, probe_devices
from ..debug_log import log_exception, write as write_debug

import asyncio
import io
import json
import math
import os
import socket
import subprocess
import sys
import wave
from collections.abc import Callable
from http.client import IncompleteRead
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler, Request, build_opener

LLAMA_DIR_ENV = "NOLA_TRANSLATOR_LLAMA_DIR"
DEFAULT_GGUF_RELATIVE = Path("hy-mt2-1.8b-q4-k-m") / "Hy-MT2-1.8B-Q4_K_M.gguf"
_HOST = "127.0.0.1"
_HEALTH_POLL_INTERVAL_S = 0.25
_MAX_WAV_BYTES = 32 * 1024 * 1024
_MAX_WAV_DURATION_S = 5 * 60
_WAV_CONTENT_TYPES = {"audio/wav", "audio/wave", "audio/x-wav"}


class LlamaServerError(RuntimeError):
    """llama-server failed to start, or to serve a request."""


class LlamaOutputLimitError(LlamaServerError):
    """The generated text is incomplete and must not be committed."""


def resolve_llama_dir() -> Path | None:
    """Resolve the llama.cpp runtime directory: env → packaged → dev."""
    env_value = os.environ.get(LLAMA_DIR_ENV, "").strip()
    if env_value:
        return Path(env_value)
    if getattr(sys, "frozen", False):
        # packaged exe sits in <resources>/engine/, the llama runtime in <resources>/llama/
        return Path(sys.executable).resolve().parent.parent / "llama"
    dev_dir = Path(__file__).resolve().parents[3] / "vendor" / "llama"
    return dev_dir if dev_dir.is_dir() else None


def default_gguf_path() -> Path:
    """Resolve the default Hy-MT2 GGUF path (NOLA_TRANSLATOR_MODEL_DIR or LOCALAPPDATA)."""
    model_root = Path(
        os.environ.get(
            "NOLA_TRANSLATOR_MODEL_DIR",
            Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "Nola Translator" / "models",
        )
    )
    return model_root / DEFAULT_GGUF_RELATIVE


def _default_health_get(url: str, timeout: float) -> int:
    """GET /health; a failed connection returns 0 (not ready yet), an HTTP error returns its status code."""
    try:
        with build_opener(ProxyHandler({})).open(url, timeout=timeout) as response:  # noqa: S310 - loopback only
            return int(response.status)
    except HTTPError as error:
        return int(error.code)
    except (URLError, OSError) as error:
        log_exception("engine", "llama.health.pending", error, url=url)
        return 0


def _post_chat(url: str, payload: object, timeout: float | None) -> Any:
    """POST JSON to the local llama-server; a non-2xx response or network failure raises LlamaServerError."""
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    request = Request(
        url,
        data=body,
        method="POST",
        headers={"Content-Type": "application/json; charset=UTF-8"},
    )
    try:
        with build_opener(ProxyHandler({})).open(request, timeout=timeout) as response:  # noqa: S310 - loopback only
            raw = response.read()
    except HTTPError as error:
        raise LlamaServerError(f"llama-server 返回 HTTP {error.code}") from error
    except (URLError, OSError) as error:
        raise LlamaServerError(f"llama-server 请求失败：{error}") from error
    try:
        return json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise LlamaServerError("llama-server 响应不是有效 JSON") from error


def _get_json(url: str, timeout: float) -> Any:
    """GET JSON from the loopback llama-server without consulting system proxies."""
    request = Request(url, method="GET", headers={"Accept": "application/json"})
    try:
        with build_opener(ProxyHandler({})).open(request, timeout=timeout) as response:  # noqa: S310 - loopback only
            raw = response.read()
    except HTTPError as error:
        raise LlamaServerError(f"llama-server 返回 HTTP {error.code}") from error
    except (URLError, OSError) as error:
        raise LlamaServerError(f"llama-server 请求失败：{error}") from error
    try:
        return json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise LlamaServerError("llama-server 响应不是有效 JSON") from error


def _validate_wav(raw: bytes) -> bytes:
    try:
        with wave.open(io.BytesIO(raw), "rb") as source:
            channels = source.getnchannels()
            sample_width = source.getsampwidth()
            sample_rate = source.getframerate()
            frames = source.getnframes()
            compression = source.getcomptype()
            if compression != "NONE" or sample_width != 2:
                raise LlamaServerError("llama-server TTS 响应必须为 PCM16 WAV")
            if channels not in (1, 2):
                raise LlamaServerError("llama-server TTS 响应仅支持单声道或双声道 WAV")
            if not 8_000 <= sample_rate <= 192_000:
                raise LlamaServerError("llama-server TTS 响应采样率超出 8kHz-192kHz")
            if frames <= 0:
                raise LlamaServerError("llama-server TTS 响应没有音频帧")
            if frames > sample_rate * _MAX_WAV_DURATION_S:
                raise LlamaServerError("llama-server TTS 响应超过 5 分钟")
            pcm = source.readframes(frames)
            if len(pcm) != frames * channels * sample_width:
                raise LlamaServerError("llama-server TTS WAV 响应已截断")
    except LlamaServerError:
        raise
    except (EOFError, wave.Error) as error:
        raise LlamaServerError("llama-server TTS 响应不是有效 WAV") from error
    return raw


def _post_wav(url: str, payload: object, timeout: float) -> bytes:
    """POST JSON to loopback llama-server and return one bounded, validated WAV."""
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    request = Request(
        url,
        data=body,
        method="POST",
        headers={"Accept": "audio/wav", "Content-Type": "application/json; charset=UTF-8"},
    )
    try:
        with build_opener(ProxyHandler({})).open(request, timeout=timeout) as response:  # noqa: S310 - loopback only
            content_type = response.headers.get("Content-Type", "").split(";", 1)[0].strip().lower()
            if content_type not in _WAV_CONTENT_TYPES:
                raise LlamaServerError(f"llama-server TTS 响应类型无效：{content_type or 'missing'}")
            declared_length = response.headers.get("Content-Length")
            try:
                expected_length = int(declared_length) if declared_length is not None else None
            except ValueError as error:
                raise LlamaServerError("llama-server TTS 响应长度无效") from error
            if expected_length is not None and expected_length > _MAX_WAV_BYTES:
                raise LlamaServerError("llama-server TTS 响应超过 32 MiB")
            raw = response.read(_MAX_WAV_BYTES + 1)
    except LlamaServerError:
        raise
    except HTTPError as error:
        raise LlamaServerError(f"llama-server 返回 HTTP {error.code}") from error
    except IncompleteRead as error:
        raise LlamaServerError("llama-server TTS HTTP 响应已截断") from error
    except (URLError, OSError) as error:
        raise LlamaServerError(f"llama-server 请求失败：{error}") from error
    if len(raw) > _MAX_WAV_BYTES:
        raise LlamaServerError("llama-server TTS 响应超过 32 MiB")
    if expected_length is not None and len(raw) != expected_length:
        raise LlamaServerError("llama-server TTS HTTP 响应已截断")
    return _validate_wav(raw)


def _pick_free_port() -> int:
    """Grab a free port on 127.0.0.1 (bound, then released immediately)."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.bind((_HOST, 0))
        return int(probe.getsockname()[1])


class LlamaServerManager:
    """Single llama-server instance: GPU first, a fixed CPU fallback on failure, loopback only."""

    def __init__(
        self,
        llama_dir: Path | None = None,
        gguf_path: Path | None = None,
        *,
        popen: Callable[..., Any] | None = None,
        health_get: Callable[[str, float], int] | None = None,
        vram_delta_fn: Callable[[], float | None] | None = None,
        sleep: Callable[[float], Any] | None = None,
    ) -> None:
        # vram_delta_fn is retained for older callers; placement now uses backend logs.
        self._llama_dir_explicit = llama_dir
        self._gguf_path_explicit = gguf_path
        self._popen = popen if popen is not None else subprocess.Popen
        self._health_get = health_get if health_get is not None else _default_health_get
        self._sleep = sleep if sleep is not None else asyncio.sleep
        self._process: Any | None = None
        self._port: int | None = None
        self._ready = False
        self._inference_lock = threading.Lock()
        self.parallel_requests = 1

        self._device: str | None = None
        self._compute = ComputeOptions()
        self._selected_device: ComputeDevice | None = None
        self._logs: deque[str] = deque(maxlen=200)
        self._log_thread: threading.Thread | None = None
        self._offloaded_layers: int | None = None
        self.fallback_reason: str | None = None
        self.chat_template: str | None = None
        self._eos_token_id: int | None = None
        self.model_alias: str | None = None
        self.mmproj_path: Path | None = None

    def configure_parallel(self, count: int) -> None:
        count = max(1, count)
        if count > self.parallel_requests:
            self.parallel_requests = count
            self._ready = False

    def configure_compute(self, device: ComputeDevice, options: ComputeOptions) -> None:
        identity = lambda item: None if item is None else (item.id, item.backend, item.llamaDevice, item.llamaDeviceNative, item.totalMemoryMb)
        if identity(self._selected_device) != identity(device) or self._compute != options:
            self._ready = False
        self._selected_device = device
        self._compute = options.model_copy(deep=True)

    def _planned_gpu_layers(self, gguf: Path, device: ComputeDevice) -> int | str:
        if device.totalMemoryMb <= 0:
            return 1
        from ..local_models import _gguf_metadata

        context = self._compute.contextSize * self.parallel_requests
        options = self._compute.model_copy(update={"contextSize": context})
        workspace_mb = 512 + context / 4
        projector_mb = self.mmproj_path.stat().st_size / 2**20 if self.mmproj_path else 0
        budget_mb = device.totalMemoryMb - options.reservedVramMb - workspace_mb - projector_mb
        if budget_mb <= 0:
            return 0
        weights_mb = model_memory_mb(gguf, "llama.cpp", options) - workspace_mb
        if budget_mb >= weights_mb:
            return "all"
        metadata = _gguf_metadata(gguf)
        blocks = metadata.get(f"{metadata.get('general.architecture')}.block_count")
        if not isinstance(blocks, int) or blocks < 1:
            return 1
        # Use the average weight per transformer block for partial offload.
        return math.floor(blocks * budget_mb / weights_mb)

    @property
    def offloaded_layers(self) -> int | None:
        return self._offloaded_layers

    def _read_logs(self, process: Any) -> None:
        stream = getattr(process, "stderr", None)
        if stream is None:
            return
        try:
            while raw := stream.readline():
                if self._process is not process:
                    return
                line = raw.decode("utf-8", errors="replace") if isinstance(raw, bytes) else str(raw)
                level = "error" if any(word in line.lower() for word in ("error", "failed", "exception", "fatal")) else "info"
                write_debug("engine", f"llama.stderr.{level}", {"pid": getattr(process, "pid", None), "message": line})
                self._logs.append(line[:1024])
                match = re.search(r"offloaded\s+(\d+)(?:/\d+)?\s+layers", line)
                if match:
                    self._offloaded_layers = int(match.group(1))
                    if self._ready:
                        self._device = self._decide_device("auto", None)
        except (OSError, ValueError) as error:
            log_exception("engine", "llama.stderr.failed", error)

    @property
    def ready(self) -> bool:
        return self._ready and self._process is not None and self._process.poll() is None

    @property
    def device(self) -> str | None:
        return self._device

    @property
    def api_base_url(self) -> str:
        """Expose the ready loopback connection to the owning desktop worker only."""
        if not self._ready or self._port is None or self._process is None or self._process.poll() is not None:
            raise LlamaServerError("llama-server 未就绪")
        return f"http://{_HOST}:{self._port}/v1"

    def switch_gguf(self, gguf_path: Path, *, eos_token_id: int | None = None) -> bool:
        """Switch the selected GGUF; returns whether anything actually changed.

        llama-server cannot hot-swap models, so this clears the ready flag and lets the
        next start() relaunch with the new GGUF. stop() is async, so this only invalidates
        synchronously and leaves the process to that same start() rebuild path — the one
        outside the "already ready, return early" branch.
        """
        resolved = Path(gguf_path)
        if self._gguf_path_explicit == resolved and self._eos_token_id == eos_token_id:
            return False
        self._gguf_path_explicit = resolved
        self._eos_token_id = eos_token_id
        self._ready = False
        self._device = None
        self._port = None
        self._offloaded_layers = None
        process, self._process = self._process, None
        if process is not None:
            self._terminate(process)
        return True

    async def start(self, *, timeout_s: float | None = 45.0) -> str:
        """Start llama-server and wait until ready; returns the actual device, raises LlamaServerError on failure."""
        if (
            self._ready
            and self._device is not None
            and self._process is not None
            and self._process.poll() is None
        ):
            return self._device
        await self.stop()
        llama_dir = self._llama_dir_explicit or resolve_llama_dir()
        if llama_dir is None:
            raise LlamaServerError(f"未找到 llama.cpp 运行目录（{LLAMA_DIR_ENV} 未设置且开发/打包目录不存在）")
        exe = Path(llama_dir) / LLAMA_EXECUTABLE
        if not exe.is_file():
            raise LlamaServerError(f"未找到 {LLAMA_EXECUTABLE}：{exe}")
        gguf = self._gguf_path_explicit or default_gguf_path()
        if not gguf.is_file():
            raise LlamaServerError(f"未找到 GGUF 模型：{gguf}")
        self.fallback_reason = None
        thread_count = cpu_threads(self._compute.cpuThreads)
        failures: list[str] = []
        device = self._selected_device
        gpu_layers = 0 if device is not None and device.id == "cpu" else self._compute.gpuLayers
        if self.mmproj_path is not None and not self.mmproj_path.is_file():
            raise LlamaServerError("缺少配套 mmproj 多模态投影器")
        if gpu_layers == -1:
            if device is None:
                devices, _, _ = await asyncio.to_thread(probe_devices, llama_dir)
                device = max((item for item in devices if item.llamaDevice is not None),
                             key=lambda item: (item.score, item.totalMemoryMb), default=None)
            gpu_layers = await asyncio.to_thread(self._planned_gpu_layers, gguf, device) if device else 0
            if device and gpu_layers == 0 and not self._compute.allowCpuFallback:
                raise LlamaServerError("设备显存总容量不足，无法卸载模型层")
        attempts = [(gpu_layers, timeout_s)]
        if gpu_layers != 0 and self._compute.allowCpuFallback:
            attempts.append((0, None if timeout_s is None else timeout_s * 2))
        for ngl, attempt_timeout in attempts:
            self._logs.clear()
            self._offloaded_layers = None
            port = _pick_free_port()
            args = [
                str(exe),
                "--model", str(gguf),
                "--host", _HOST,
                "--port", str(port),
                "-ngl", str(ngl),
                "-c", str(self._compute.contextSize * self.parallel_requests),
                "-np", str(self.parallel_requests),
                "-b", "128",
                "-ub", "128",
                "-t", str(thread_count),
                "-tb", str(thread_count),
                "--split-mode", "none",
                "--main-gpu", "0",
                "--fit", "off",
                "--flash-attn", self._compute.flashAttention,
                "--jinja",
                # llama.cpp server README: skip its default empty inference run.
                "--no-warmup",
            ]
            if ngl == 0:
                args.extend(["--device", "none"])
            elif device and device.llamaDevice:
                args.extend(["--device", device.llamaDevice])
            child_env = dict(os.environ)
            if self.mmproj_path is not None:
                args.extend(["--mmproj", str(self.mmproj_path)])
                if ngl == 0:
                    args.append("--no-mmproj-offload")
            if self.chat_template is not None:
                args.extend(["--chat-template", self.chat_template])
            if self._eos_token_id is not None:
                args.extend(["--override-kv", f"tokenizer.ggml.eos_token_id=int:{self._eos_token_id}"])
            if self.model_alias is not None:
                args.extend(["--alias", self.model_alias])
            if ngl != 0 and device and device.backend == "openvino":
                # b11532 chooses its native OpenVINO device via this variable, not --device.
                # Source: ggml/src/ggml-openvino/ggml-openvino.cpp device descriptions.
                native = device.llamaDeviceNative
                if not native:
                    raise LlamaServerError("OpenVINO 设备缺少原生标识，请重新检查计算设备")
                child_env["GGML_OPENVINO_DEVICE"] = native
            assert args[args.index("--host") + 1] == _HOST, "只能绑定 127.0.0.1"
            try:
                process = self._popen(
                    args,
                    cwd=str(llama_dir),
                    env=child_env,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.PIPE,
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                )
            except OSError as error:
                raise LlamaServerError(f"无法启动 llama-server：{error}") from error
            self._process = process
            self._log_thread = threading.Thread(target=self._read_logs, args=(process,), daemon=True)
            self._log_thread.start()
            if await self._wait_ready(process, port, attempt_timeout):
                self._port = port
                self._ready = True
                self._device = self._decide_device(ngl, None)
                return self._device
            reason = "进程提前退出" if process.poll() is not None else "健康检查超时"
            self._terminate(process)
            self._log_thread.join(timeout=1)
            diagnostic = " ".join(list(self._logs)[-8:])[-1024:].strip()
            write_debug("engine", "llama.start.failed", {
                "pid": getattr(process, "pid", None), "exitCode": process.poll(), "reason": reason,
                "gpuLayers": ngl, "timeoutSeconds": attempt_timeout, "logs": list(self._logs),
            })
            failures.append(f"ngl={ngl}: {reason}" + (f"；{diagnostic}" if diagnostic else ""))
            log_detail = "".join(self._logs).lower()
            if self._process is process:
                self._process = None
            if ngl != 0:
                resource_error = any(marker in log_detail for marker in (
                    "out of memory", "failed to allocate", "cuda error", "no cuda-capable device", "device lost",
                ))
                if not resource_error:
                    break
                if self._compute.allowCpuFallback:
                    self.fallback_reason = "GPU 加载失败，已按设置回退 CPU"
        self._offloaded_layers = None
        raise LlamaServerError(f"llama-server 启动失败（{exe}）：" + "；".join(failures))

    async def stop(self) -> None:
        """Terminate llama-server and its child processes; idempotent."""
        process, self._process = self._process, None
        self._ready = False
        self._device = None
        self._port = None
        self._offloaded_layers = None
        if process is None:
            return
        self._terminate(process)

    def chat_sync(
        self, messages: list[dict], *, timeout_s: float | None = 10.0,
        chat_template_kwargs: dict[str, object] | None = None, max_tokens: int | None = None,
    ) -> str:
        """POST /v1/chat/completions for the owning task, returning generated text."""
        with self._inference_lock:
            return self._chat_locked(messages, timeout_s=timeout_s,
                chat_template_kwargs=chat_template_kwargs, max_tokens=max_tokens)

    def require_output_modality_sync(self, modality: str, *, timeout_s: float = 10.0) -> None:
        """Require the resident model to advertise an output modality through /v1/models."""
        requested = modality.strip().lower()
        if not requested:
            raise ValueError("Output modality must not be empty")
        result = _get_json(f"{self.api_base_url}/models", timeout_s)
        models = result.get("data") if isinstance(result, dict) else None
        if isinstance(models, list):
            for model in models:
                architecture = model.get("architecture") if isinstance(model, dict) else None
                modalities = architecture.get("output_modalities") if isinstance(architecture, dict) else None
                if isinstance(modalities, list) and requested in {
                    str(value).lower() for value in modalities
                }:
                    return
        raise LlamaServerError(f"llama-server 当前模型不支持 {requested} 输出")

    def tts_voices_sync(self, *, timeout_s: float = 10.0) -> list[str]:
        """Return the predefined voices exposed by the resident audio model."""
        result = _get_json(f"{self.api_base_url.removesuffix('/v1')}/props", timeout_s)
        values = result.get("voices") if isinstance(result, dict) else None
        if not isinstance(values, list):
            return []
        voices: list[str] = []
        for value in values:
            voice = value if isinstance(value, str) else value.get("id") if isinstance(value, dict) else None
            if isinstance(voice, str) and voice.strip() and voice.strip() not in voices:
                voices.append(voice.strip())
        return voices

    def tts_sync(
        self,
        text: str,
        *,
        language: str = "auto",
        conditioning: dict[str, Any] | None = None,
        voice: str | None = None,
        reference_audio: str | None = None,
        controls: dict[str, Any] | None = None,
        timeout_s: float = 180,
    ) -> bytes:
        """POST /v1/audio/speech for the owning task, returning a validated PCM16 WAV."""
        condition = conditioning if conditioning is not None else {"kind": "engine-default"}
        kind = condition.get("kind")
        is_kokoro = "kokoro" in (self.model_alias or "").casefold()
        if is_kokoro and (kind == "reference-audio" or reference_audio is not None):
            raise ValueError("Kokoro llama.cpp 不支持 reference audio")
        supported_conditioning = ("engine-default", "preset") if is_kokoro else ("engine-default", "reference-audio")
        if kind not in supported_conditioning:
            raise ValueError(f"llama-server TTS 不支持 conditioning：{kind}")
        selected_voice = voice.strip() if isinstance(voice, str) and voice.strip() else None
        if kind == "preset":
            preset_voice = condition.get("voiceId")
            if not isinstance(preset_voice, str) or not preset_voice.strip():
                raise ValueError("preset conditioning 需要 voiceId")
            preset_voice = preset_voice.strip()
            if selected_voice is not None and selected_voice != preset_voice:
                raise ValueError("voice 与 preset conditioning 不一致")
            selected_voice = preset_voice
        if selected_voice is not None and not is_kokoro:
            raise ValueError("当前 llama-server TTS 模型不支持预设音色")
        allowed_controls = {"seed", "speed"} if is_kokoro else {"seed"}
        unsupported_controls = sorted(
            key for key, value in (controls or {}).items()
            if key not in allowed_controls and value not in (None, "")
        )
        if unsupported_controls:
            raise ValueError("llama-server TTS 不支持控制项：" + ", ".join(unsupported_controls))
        if kind == "engine-default" and reference_audio is not None:
            raise ValueError("reference_audio 仅可用于 reference-audio conditioning")
        if kind == "reference-audio" and not reference_audio:
            raise ValueError("reference-audio conditioning 需要 reference_audio")

        normalized_language = (language or "auto").strip().replace("_", "-").lower()
        if is_kokoro:
            if normalized_language in ("", "auto"):
                request_language = None
            elif normalized_language in ("en", "en-us"):
                request_language = "en-us"
            elif normalized_language == "en-gb":
                request_language = "en-gb"
            else:
                raise ValueError("Kokoro llama.cpp 仅支持 en-US 或 en-GB 文本规范化")
        else:
            request_language = normalized_language.split("-", 1)[0] or "auto"
        payload: dict[str, Any] = {
            "model": self.model_alias or "local",
            "input": text,
            "response_format": "wav",
        }
        if request_language is not None:
            payload["lang"] = request_language
        if selected_voice is not None:
            payload["voice"] = selected_voice
        if kind == "reference-audio":
            assert reference_audio is not None
            if reference_audio.startswith("data:"):
                prefix, separator, encoded_audio = reference_audio.partition(",")
                if not separator or ";base64" not in prefix.lower() or not encoded_audio:
                    raise ValueError("reference_audio 必须是有效的 base64 data URI")
            else:
                encoded_audio = reference_audio
            payload["speaker_ref_b64"] = encoded_audio
            if condition.get("transcript") is not None:
                payload["speaker_ref_text"] = condition["transcript"]
        seed = (controls or {}).get("seed")
        if seed is not None:
            payload["seed"] = seed
        speed = (controls or {}).get("speed")
        if speed is not None:
            if (isinstance(speed, bool) or not isinstance(speed, (int, float))
                    or not math.isfinite(speed) or speed <= 0):
                raise ValueError("speed 必须是大于 0 的有限数值")
            payload["speed"] = float(speed)
        with self._inference_lock:
            return _post_wav(f"{self.api_base_url}/audio/speech", payload, timeout_s)

    def wait_idle(self) -> None:
        """A cancelled HTTP worker can still be using the resident native server."""
        with self._inference_lock:
            pass

    def chat_batch_sync(self, messages: list[list[dict]], **options) -> list[str]:
        from concurrent.futures import ThreadPoolExecutor

        if not 1 <= len(messages) <= self.parallel_requests:
            raise ValueError("Batch exceeds the reserved llama-server slots")
        with self._inference_lock, ThreadPoolExecutor(max_workers=len(messages)) as executor:
            return list(executor.map(lambda item: self._chat_locked(item, timeout_s=options.get("timeout_s", 120),
                chat_template_kwargs=options.get("chat_template_kwargs"), max_tokens=options.get("max_tokens")), messages))

    def _chat_locked(self, messages: list[dict], *, timeout_s: float | None,
                     chat_template_kwargs: dict[str, object] | None = None,
                     max_tokens: int | None = None) -> str:
        port = self._port
        if (
            not self._ready
            or port is None
            or self._process is None
            or self._process.poll() is not None
        ):
            raise LlamaServerError("llama-server 未就绪")
        payload = {"messages": messages, "temperature": 0, "stream": False}
        if chat_template_kwargs is not None:
            payload["chat_template_kwargs"] = chat_template_kwargs
        if max_tokens is None:
            _, max_tokens = self._compute.translation_limits("llama")
        if max_tokens is not None:
            payload["max_tokens"] = max_tokens
        result = _post_chat(
            f"http://{_HOST}:{port}/v1/chat/completions",
            payload,
            timeout_s,
        )
        try:
            choice = result["choices"][0]  # type: ignore[index]
            content = choice["message"]["content"]
        except (KeyError, IndexError, TypeError) as error:
            raise LlamaServerError("llama-server 响应格式无效") from error
        if choice.get("finish_reason") == "length":
            raise LlamaOutputLimitError("llama-server 达到输出上限")
        if not isinstance(content, str):
            raise LlamaServerError("llama-server 响应格式无效")
        return content.strip()

    async def _wait_ready(self, process: Any, port: int, timeout_s: float | None) -> bool:
        """Poll /health until 200; a dead process or a timeout counts as failure."""
        url = f"http://{_HOST}:{port}/health"
        clock = asyncio.get_running_loop().time
        deadline = None if timeout_s is None else clock() + max(timeout_s, 0.0)
        while True:
            if process.poll() is not None:
                return False
            try:
                status = int(self._health_get(url, timeout=1.0))
            except Exception as error:
                log_exception("engine", "llama.health.failed", error, url=url)
                status = 0
            if status == 200:
                return True
            if deadline is not None and clock() >= deadline:
                return False
            await self._sleep(_HEALTH_POLL_INTERVAL_S)

    def _decide_device(self, ngl: str | int, baseline: float | None) -> str:
        """Report backend log evidence; missing evidence stays unknown."""
        if ngl == 0:
            return "cpu"
        if self._offloaded_layers == 0:
            return "cpu"
        if self._offloaded_layers is None:
            return "unknown"
        return self._selected_device.name if self._selected_device else "GPU"

    def _terminate(self, process: Any) -> None:
        """Terminate the process: on Windows taskkill the whole child tree, otherwise terminate+wait."""
        pid = getattr(process, "pid", None)
        killed_tree = False
        if os.name == "nt" and isinstance(process, subprocess.Popen) and pid:
            try:
                taskkill = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "taskkill.exe"
                subprocess.run(
                    [str(taskkill), "/PID", str(pid), "/T", "/F"],
                    capture_output=True,
                    timeout=10,
                    check=True,
                )
                killed_tree = True
            except Exception:
                killed_tree = False
        if not killed_tree:
            try:
                if process.poll() is None:
                    process.terminate()
            except Exception:
                pass
        try:
            process.wait(timeout=5)
        except Exception:
            pass
