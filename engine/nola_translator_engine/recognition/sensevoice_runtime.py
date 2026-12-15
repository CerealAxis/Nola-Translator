"""SenseVoiceSmall runtime: funasr local-directory load, tag parsing, protocol language-code mapping.

The model is non-autoregressive: every ``transcribe`` re-transcribes the whole audio it is
given and takes no continuation prefix, so ``prefix`` is ignored here. Output looks like
``<|zh|><|NEUTRAL|><|Speech|><|withitn|>...`` — the leading tag run is language, emotion,
audio event, ITN flag, in that order.
"""

from __future__ import annotations
from ..compute import cpu_threads, default_torch_device, release_device_cache

import gc
import os
import re
import threading
from time import monotonic
from pathlib import Path
from typing import Any

import numpy as np
from numpy.typing import NDArray

from .base import ModelUnavailable, local_hotwords
from ..debug_log import write as write_debug

SAMPLE_RATE = 16_000
# Per-transcribe dynamic-batch duration cap in seconds, matching the official demo.
BATCH_SIZE_S = 60

# The five languages the model's lid_dict covers; every other protocol code falls back to
# auto and is decided by the model.
SUPPORTED_LANGUAGES = frozenset({"zh", "en", "yue", "ja", "ko"})

FUN_ASR_LANGUAGE_PROMPTS = {
    "zh": "中文", "en": "英文", "yue": "粤语", "ja": "日文", "ko": "韩文",
    "vi": "越南语", "id": "印尼语", "th": "泰语", "ms": "马来语", "tl": "菲律宾语",
    "fil": "菲律宾语", "ar": "阿拉伯语", "hi": "印地语", "bg": "保加利亚语",
    "hr": "克罗地亚语", "cs": "捷克语", "da": "丹麦语", "nl": "荷兰语",
    "et": "爱沙尼亚语", "fi": "芬兰语", "el": "希腊语", "hu": "匈牙利语",
    "ga": "爱尔兰语", "lv": "拉脱维亚语", "lt": "立陶宛语", "mt": "马耳他语",
    "pl": "波兰语", "pt": "葡萄牙语", "ro": "罗马尼亚语", "sk": "斯洛伐克语",
    "sl": "斯洛文尼亚语", "sv": "瑞典语",
}

_TAG_PREFIX = re.compile(r"^(?:<\|[^|]*\|>)+")
_TAG = re.compile(r"<\|([^|]*)\|>")

# Voice activity detection belongs to Silero VAD, so funasr's extra fsmn-vad model
# is deliberately not pulled in. disable_update turns off funasr's startup version check so
# the offline path never reaches out to the network.


class SenseVoiceModelUnavailable(ModelUnavailable):
    """SenseVoiceSmall unavailable: directory missing, or funasr failed to load."""


class SenseVoiceRuntime:
    """In-process SenseVoiceSmall runtime: load once, single-flight inference."""

    def __init__(self, model_dir: Path, *, device: str | None = None, threads: int = 0) -> None:
        self.model_dir = Path(model_dir)
        self._load_lock = threading.Lock()
        self._inference_lock = threading.Lock()
        self._loaded = False
        self._device: str | None = None
        self._model: Any = None
        self._requested_device = device
        self.threads = threads

    @property
    def loaded(self) -> bool:
        return self._loaded

    @property
    def device(self) -> str | None:
        return self._device

    def describe(self) -> str:
        return self._device if self._loaded else "unloaded"

    def load(self) -> None:
        """Thread-safe one-shot load; failure raises SenseVoiceModelUnavailable."""
        import torch
        with self._load_lock:
            if self._loaded:
                return
            try:
                started_at = monotonic()
                from funasr import AutoModel
                write_debug('engine', 'model.import.timing', {'adapter': 'sensevoice', 'elapsedMs': round((monotonic() - started_at) * 1000)})
            except Exception as error:
                raise SenseVoiceModelUnavailable(
                    f"无法导入 funasr：{type(error).__name__}: {error}"
                ) from error
            device = self._requested_device or default_torch_device()
            # funasr preprocessing still burns CPU, and the default thread pool can take the cores video playback needs.
            torch.set_num_threads(cpu_threads(self.threads))
            try:
                started_at = monotonic()
                model = AutoModel(
                    model=str(self.model_dir), device=device, disable_update=True,
                    ncpu=cpu_threads(self.threads), trust_remote_code=False,
                )
                write_debug('engine', 'model.weights.timing', {'adapter': 'sensevoice', 'elapsedMs': round((monotonic() - started_at) * 1000)})
            except Exception as error:
                raise SenseVoiceModelUnavailable(
                    f"无法从 {self.model_dir} 加载 SenseVoiceSmall 模型"
                    f"（{type(error).__name__}: {error}）"
                ) from error
            self._model = model
            self._device = device
            self._loaded = True

    def wait_idle(self) -> None:
        """Keep cancelled native inference reserved without unloading reusable weights."""
        with self._inference_lock:
            pass

    def unload(self) -> None:
        """Wait for in-flight inference to finish, then drop weights and clear the CUDA cache."""
        with self._inference_lock:
            with self._load_lock:
                model = self._model
                device = self._device or self._requested_device
                self._model = None
                self._loaded = False
                self._device = None
            del model
            gc.collect()
            release_device_cache(device)

    def transcribe(
        self,
        samples: NDArray[np.float32],
        *,
        prefix: str | None = None,
        language: str | None = None,
    ) -> tuple[str, str | None]:
        del prefix  # non-autoregressive models take no continuation prefix; every block is a fresh whole-segment pass
        with self._inference_lock:
            return self._transcribe_locked(samples, language=language)

    def _transcribe_locked(
        self, samples: NDArray[np.float32], *, language: str | None
    ) -> tuple[str, str | None]:
        audio = np.asarray(samples, dtype=np.float32).reshape(-1)
        if audio.size == 0:
            return "", None
        self.load()
        assert self._model is not None

        requested = (language or "auto").strip().lower()
        hint = requested if requested in SUPPORTED_LANGUAGES else "auto"
        results = self._model.generate(
            input=np.ascontiguousarray(audio, dtype=np.float32),
            cache={},
            language=hint,
            use_itn=True,
            batch_size_s=BATCH_SIZE_S,
        )
        if not results:
            return "", None
        return _parse_text(str(results[0].get("text") or ""))


    def transcribe_batch(self, samples, *, language=None):
        with self._inference_lock:
            self.load()
            hint = language if language in SUPPORTED_LANGUAGES else "auto"
            results = self._model.generate(input=[np.ascontiguousarray(item, dtype=np.float32) for item in samples],
                cache={}, language=hint, use_itn=True, batch_size=len(samples), batch_size_s=BATCH_SIZE_S)
            if len(results) != len(samples):
                raise ValueError("ASR batch result count mismatch")
            return [_parse_text(str(item.get("text") or "")) for item in results]


def _parse_text(raw: str) -> tuple[str, str | None]:
    """``<|lang|><|emo|><|event|><|itn|>body`` → (body, protocol language code)."""
    text = raw.strip()
    tags = _TAG_PREFIX.match(text)
    if tags is None:
        return "", None
    language = _TAG.match(tags.group(0))
    body = text[tags.end() :].strip()
    if not body or body == "❓":
        return "", None
    detected = language.group(1).lower() if language else ""
    return body, detected if detected in SUPPORTED_LANGUAGES else None


class FunAsrRuntime(SenseVoiceRuntime):
    """Run built-in FunASR models without assuming SenseVoice output tags or languages."""

    def _transcribe_locked(self, samples, *, language):
        audio = np.asarray(samples, dtype=np.float32).reshape(-1)
        if not audio.size:
            return "", language
        import torch

        self.load()
        requested = (language or "").strip().lower()
        results = self._model.generate(
            input=torch.from_numpy(np.ascontiguousarray(audio)),
            cache={},
            language=FUN_ASR_LANGUAGE_PROMPTS.get(requested),
            hotwords=list(local_hotwords()),
            itn=True,
            batch_size_s=BATCH_SIZE_S,
        )
        raw = self._result_text(results)
        if _TAG_PREFIX.match(raw):
            return _parse_text(raw)
        return raw, requested if requested in FUN_ASR_LANGUAGE_PROMPTS else None

    def transcribe_batch(self, samples, *, language=None):
        import torch

        with self._inference_lock:
            self.load()
            requested = (language or "").strip().lower()
            results = self._model.generate(
                input=[torch.from_numpy(np.ascontiguousarray(item, dtype=np.float32))
                       for item in samples],
                cache={},
                language=FUN_ASR_LANGUAGE_PROMPTS.get(requested),
                hotwords=list(local_hotwords()),
                itn=True,
                batch_size_s=BATCH_SIZE_S,
            )
            if not isinstance(results, list) or len(results) != len(samples):
                raise ValueError("ASR batch result count mismatch")
            detected = requested if requested in FUN_ASR_LANGUAGE_PROMPTS else None
            return [(self._result_text([item]), detected) for item in results]

    @staticmethod
    def _result_text(results) -> str:
        if not isinstance(results, list) or any(
            not isinstance(item, dict) or "text" not in item for item in results
        ):
            raise SenseVoiceModelUnavailable("FunASR returned invalid transcription results")
        return " ".join(str(item["text"]).strip() for item in results).strip()


_runtimes: dict[tuple, SenseVoiceRuntime] = {}
_runtimes_lock = threading.Lock()


def get_sensevoice_runtime(model_dir: Path, **options) -> SenseVoiceRuntime:
    """Cache by resolved model directory and compute options."""
    resolved = Path(model_dir).resolve()
    key = (os.path.normcase(str(resolved)), tuple(sorted(options.items())))
    with _runtimes_lock:
        runtime = _runtimes.get(key)
        if runtime is None:
            runtime = SenseVoiceRuntime(resolved, **options)
            _runtimes[key] = runtime
        return runtime
