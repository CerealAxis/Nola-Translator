"""SenseVoiceSmall inference through sherpa-onnx's native offline recognizer."""
from __future__ import annotations

import gc
from pathlib import Path
import re
import threading
from typing import Any

import numpy as np

from .base import ModelUnavailable
from ..compute import cpu_threads


SAMPLE_RATE = 16_000
SUPPORTED_LANGUAGES = frozenset({"zh", "en", "yue", "ja", "ko"})
_LANGUAGE_TAG = re.compile(r"^<\|([^|]+)\|>$")


class SenseVoiceSherpaUnavailable(ModelUnavailable):
    pass


def _language_code(value: object, requested: str | None) -> str | None:
    detected = str(value or "").strip().lower()
    match = _LANGUAGE_TAG.match(detected)
    if match:
        detected = match.group(1).lower()
    if detected in SUPPORTED_LANGUAGES:
        return detected
    requested = (requested or "").strip().lower()
    return requested if requested in SUPPORTED_LANGUAGES else None


class SenseVoiceSherpaRuntime:
    """Thread-safe wrapper around ``OfflineRecognizer.from_sense_voice``.

    The shipped recognizer is configured for automatic language detection. A language
    argument is retained as the protocol fallback when sherpa does not expose a detected
    language for a result.
    """

    def __init__(
        self,
        model_dir: Path,
        *,
        threads: int = 0,
        provider: str = "cpu",
    ) -> None:
        self.model_dir = Path(model_dir)
        self.threads = threads
        self.provider = provider
        self._recognizer: Any = None
        self._load_lock = threading.Lock()
        self._inference_lock = threading.Lock()

    @property
    def loaded(self) -> bool:
        return self._recognizer is not None

    @property
    def execution_backend(self) -> str:
        return self.provider

    def describe(self) -> str:
        return f"sherpa-onnx/{self.provider}" if self.loaded else "unloaded"

    def _files(self) -> tuple[Path, Path]:
        model = self.model_dir / "model.int8.onnx"
        tokens = self.model_dir / "tokens.txt"
        missing = [path.name for path in (model, tokens) if not path.is_file()]
        if missing:
            raise SenseVoiceSherpaUnavailable(
                f"SenseVoice sherpa-onnx 模型文件缺失：{', '.join(missing)}"
            )
        return model, tokens

    def load(self) -> None:
        with self._load_lock:
            if self.loaded:
                return
            model, tokens = self._files()
            try:
                import sherpa_onnx
            except ImportError as error:
                raise SenseVoiceSherpaUnavailable("未安装 sherpa-onnx 运行组件。") from error
            try:
                self._recognizer = sherpa_onnx.OfflineRecognizer.from_sense_voice(
                    model=str(model),
                    tokens=str(tokens),
                    num_threads=cpu_threads(self.threads),
                    sample_rate=SAMPLE_RATE,
                    feature_dim=80,
                    language="",
                    use_itn=True,
                    provider=self.provider,
                )
            except Exception as error:
                self._recognizer = None
                raise SenseVoiceSherpaUnavailable(
                    f"sherpa-onnx 无法加载 SenseVoiceSmall：{error}"
                ) from error

    @staticmethod
    def _result(stream: Any, requested: str | None) -> tuple[str, str | None]:
        result = stream.result
        text = str(getattr(result, "text", "") or "").strip()
        language = _language_code(
            getattr(result, "lang", None) or getattr(result, "language", None),
            requested,
        )
        return text, language if text else None

    def transcribe(
        self,
        samples,
        *,
        prefix: str | None = None,
        language: str | None = None,
    ) -> tuple[str, str | None]:
        del prefix
        audio = np.asarray(samples, dtype=np.float32).reshape(-1)
        if not audio.size:
            return "", None
        with self._inference_lock:
            self.load()
            stream = self._recognizer.create_stream()
            stream.accept_waveform(SAMPLE_RATE, np.ascontiguousarray(audio))
            self._recognizer.decode_stream(stream)
            return self._result(stream, language)

    def transcribe_batch(self, samples, *, language: str | None = None):
        arrays = [np.asarray(item, dtype=np.float32).reshape(-1) for item in samples]
        output: list[tuple[str, str | None]] = [("", None)] * len(arrays)
        indices = [index for index, audio in enumerate(arrays) if audio.size]
        if not indices:
            return output
        with self._inference_lock:
            self.load()
            streams = [self._recognizer.create_stream() for _ in indices]
            for stream, index in zip(streams, indices):
                stream.accept_waveform(SAMPLE_RATE, np.ascontiguousarray(arrays[index]))
            self._recognizer.decode_streams(streams)
            for index, stream in zip(indices, streams):
                output[index] = self._result(stream, language)
        return output

    def wait_idle(self) -> None:
        with self._inference_lock:
            pass

    def unload(self) -> None:
        with self._inference_lock:
            with self._load_lock:
                recognizer = self._recognizer
                self._recognizer = None
            del recognizer
            gc.collect()
