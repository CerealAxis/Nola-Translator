"""Shared recognizer contracts."""

from __future__ import annotations

from contextvars import ContextVar
from dataclasses import dataclass
from functools import lru_cache
import os
from pathlib import Path
from typing import Literal, Protocol

import numpy as np
from numpy.typing import NDArray

from ..audio.resample import AudioFrame


hotwords_enabled = ContextVar("hotwords_enabled", default=True)


def local_hotwords() -> tuple[str, ...]:
    if not hotwords_enabled.get():
        return ()
    if os.environ.get("NOLA_TEXT_PROCESSING_PATH"):
        from ..backend.text_processing import current_document

        values = current_document().get("values", {})
        if not values.get("hotwordsEnabled", True):
            return ()
        if "hotwordLibraries" in values:
            libraries = values["hotwordLibraries"]
            if not isinstance(libraries, list):
                return ()
            return _normalize_hotwords([
                word for library in libraries
                if isinstance(library, dict) and library.get("enabled") and isinstance(library.get("words"), list)
                for word in library["words"]
            ])
    root = os.environ.get("NOLA_TRANSLATOR_MODEL_DIR")
    if not root:
        return ()
    path = Path(root) / "hotwords.txt"
    try:
        stat = path.stat()
        return _read_hotwords(path, stat.st_mtime_ns, stat.st_size)
    except (OSError, UnicodeError):
        return ()


@lru_cache(maxsize=1)
def _read_hotwords(path: Path, modified_ns: int, size: int) -> tuple[str, ...]:
    # Bound the context added to every streaming chunk.
    if size > 64 * 1024:
        return ()
    return _normalize_hotwords(path.read_text(encoding="utf-8-sig").splitlines())


def _normalize_hotwords(lines: list[str]) -> tuple[str, ...]:
    words: dict[str, None] = {}
    remaining = 512
    for line in lines:
        if not isinstance(line, str):
            continue
        word = line.strip()
        if not word or word in words or "<|" in word or "\x00" in word or len(word) > 64:
            continue
        if len(word) > remaining:
            break
        words[word] = None
        remaining -= len(word) + 2
    return tuple(words)


@dataclass(frozen=True, slots=True)
class NativeTranslation:
    target_language: str
    text: str | None = None
    state: Literal["pending", "complete", "failed"] = "pending"
    error_code: str | None = None


@dataclass(frozen=True, slots=True)
class RecognitionUpdate:
    segment_id: str
    revision: int
    started_at_ms: float
    ended_at_ms: float | None
    source_text: str
    language: str | None
    is_final: bool
    native_translation: NativeTranslation | None = None
    # The observed boundary's Unix clock, separate from the audio timeline.
    boundary_at_ms: float | None = None


class ModelUnavailable(RuntimeError):
    """Recognition model unavailable: directory missing or weights failed to load;
    runtime.py maps this to modelUnavailable.
    """


class Recognizer(Protocol):
    async def accept(self, frame: AudioFrame) -> list[RecognitionUpdate]: ...
    async def flush(self, ended_at_ms: float) -> list[RecognitionUpdate]: ...
    async def close(self) -> None: ...


class Transcriber(Protocol):
    """The minimal model interface the streaming scheduler depends on."""

    @property
    def loaded(self) -> bool: ...

    def transcribe(
        self,
        samples: NDArray[np.float32],
        *,
        prefix: str | None = None,
        language: str | None = None,
    ) -> tuple[str, str | None]: ...


def create_cloud_recognizer(config, *, latency_detection: bool = False):
    if config.recognitionProvider == "deepseek":
        from .deepseek import DeepSeekRecognizer

        return DeepSeekRecognizer(config, latency_detection=latency_detection)
    if config.recognitionProvider == "minimax":
        from .minimax import MiniMaxRecognizer

        return MiniMaxRecognizer(config, latency_detection=latency_detection)
    from .aliyun import AliyunRecognizer, AliyunInferenceRecognizer, INFERENCE_ASR_MODELS

    if config.recognitionOptions and config.recognitionOptions.model in INFERENCE_ASR_MODELS:
        return AliyunInferenceRecognizer(config)
    return AliyunRecognizer(config, latency_detection=latency_detection)
