"""CPU sherpa-onnx adapter for pinned offline ASR snapshots."""
from __future__ import annotations

import gc
from pathlib import Path
import threading

import numpy as np

from .base import ModelUnavailable
from .qwen_runtime import CODE_TO_NAME
from ..compute import cpu_threads

SAMPLE_RATE = 16_000
END_OF_TEXT = "<|endoftext|>"


def _clean_text(text: str) -> str:
    return text.partition(END_OF_TEXT)[0].strip()


class SherpaOnnxModelUnavailable(ModelUnavailable):
    pass


class SherpaOnnxRuntime:
    def __init__(self, model_dir: Path, *, threads: int = 0) -> None:
        self.model_dir = Path(model_dir)
        self.threads = threads
        self._recognizer = None
        self._lock = threading.RLock()

    @property
    def loaded(self) -> bool:
        return self._recognizer is not None

    @property
    def execution_backend(self) -> str:
        return "cpu"

    def describe(self) -> str:
        return "sherpa-onnx/cpu" if self.loaded else "unloaded"

    def load(self) -> None:
        with self._lock:
            if self.loaded:
                return
            paths = {
                "conv_frontend": self.model_dir / "conv_frontend.onnx",
                "encoder": self.model_dir / "encoder.int8.onnx",
                "decoder": self.model_dir / "decoder.int8.onnx",
                "tokenizer": self.model_dir / "tokenizer",
            }
            missing = [str(path) for path in paths.values() if not path.exists()]
            if missing:
                raise SherpaOnnxModelUnavailable(f"sherpa-onnx 模型文件缺失：{', '.join(missing)}")
            try:
                import sherpa_onnx

                self._recognizer = sherpa_onnx.OfflineRecognizer.from_qwen3_asr(
                    conv_frontend=str(paths["conv_frontend"]),
                    encoder=str(paths["encoder"]),
                    decoder=str(paths["decoder"]),
                    tokenizer=str(paths["tokenizer"]),
                    num_threads=cpu_threads(self.threads),
                    sample_rate=SAMPLE_RATE,
                    feature_dim=128,
                    provider="cpu",
                    max_total_len=512,
                    max_new_tokens=128,
                )
            except Exception as error:
                self._recognizer = None
                raise SherpaOnnxModelUnavailable(
                    f"无法从 {self.model_dir} 加载 sherpa-onnx 模型（{type(error).__name__}: {error}）"
                ) from error

    @staticmethod
    def _language_hint(language: str | None) -> tuple[str | None, str | None]:
        requested = (language or "").strip().lower()
        if requested == "tl":
            requested = "fil"
        return CODE_TO_NAME.get(requested), requested if requested in CODE_TO_NAME else None

    def _stream(self, audio: np.ndarray, language: str | None):
        assert self._recognizer is not None
        stream = self._recognizer.create_stream()
        hint, _ = self._language_hint(language)
        if hint:
            stream.set_option("language", hint)
        stream.accept_waveform(SAMPLE_RATE, np.ascontiguousarray(audio, dtype=np.float32))
        return stream

    def transcribe(self, samples, *, prefix=None, language=None):
        del prefix
        audio = np.asarray(samples, dtype=np.float32).reshape(-1)
        if not audio.size:
            return "", None
        with self._lock:
            self.load()
            stream = self._stream(audio, language)
            self._recognizer.decode_stream(stream)
            _, requested = self._language_hint(language)
            return _clean_text(str(stream.result.text or "")), requested

    def transcribe_batch(self, samples, *, language=None):
        clips = [np.asarray(item, dtype=np.float32).reshape(-1) for item in samples]
        with self._lock:
            self.load()
            active = [(index, self._stream(audio, language)) for index, audio in enumerate(clips) if audio.size]
            if active:
                self._recognizer.decode_streams([stream for _, stream in active])
            _, requested = self._language_hint(language)
            results = [("", None) for _ in clips]
            for index, stream in active:
                results[index] = (_clean_text(str(stream.result.text or "")), requested)
            return results

    def wait_idle(self) -> None:
        with self._lock:
            pass

    def unload(self) -> None:
        with self._lock:
            self._recognizer = None
        gc.collect()
