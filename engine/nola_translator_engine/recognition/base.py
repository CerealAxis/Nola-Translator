"""Recognizer factory, hotwords and compatibility imports for shared contracts."""

from __future__ import annotations

from contextvars import ContextVar
from functools import lru_cache
import os
from pathlib import Path

from .contracts import (
    ModelUnavailable as ModelUnavailable,
    NativeTranslation as NativeTranslation,
    RecognitionUpdate as RecognitionUpdate,
    Recognizer as Recognizer,
    Transcriber as Transcriber,
)


hotwords = ContextVar("hotwords", default=None)


def local_hotwords() -> tuple[str, ...]:
    selected = hotwords.get()
    if selected is not None:
        return _normalize_hotwords(selected)
    if os.environ.get("NOLA_TEXT_PROCESSING_PATH"):
        return ()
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
