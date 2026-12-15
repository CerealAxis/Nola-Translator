"""VibeVoice-ASR adapters for the official Transformers and llama.cpp releases."""
from __future__ import annotations

from dataclasses import dataclass
import gc
import json
from pathlib import Path
import re
import threading
from typing import Any

import numpy as np

from .base import ModelUnavailable, local_hotwords
from .llama_asr import LlamaAsrRuntime
from ..compute import cpu_threads, default_torch_device, release_device_cache, resolve_dtype


INPUT_SAMPLE_RATE = 16_000
MODEL_SAMPLE_RATE = 24_000
_SPECIAL_TOKEN = re.compile(r"<\|[^|]+\|>")


class VibeVoiceUnavailable(ModelUnavailable):
    pass


def _extract_transcription(raw: object) -> str:
    """Flatten VibeVoice's speaker/timestamp JSON while accepting plain text output."""
    text = _SPECIAL_TOKEN.sub("", str(raw or "")).strip()
    start, end = text.find("["), text.rfind("]")
    if start >= 0 and end > start:
        try:
            entries = json.loads(text[start : end + 1])
        except (json.JSONDecodeError, TypeError):
            entries = None
        if isinstance(entries, list):
            parts = [
                str(entry.get("Content") or entry.get("content") or "").strip()
                for entry in entries
                if isinstance(entry, dict)
            ]
            joined = " ".join(part for part in parts if part)
            if joined:
                return joined
    return text


class VibeVoiceLlamaRuntime(LlamaAsrRuntime):
    """VibeVoice GGUF audio input through llama.cpp's multimodal server."""

    def __init__(self, manager) -> None:
        super().__init__(manager, qwen_format=False)

    @staticmethod
    def _parse(raw, prefill, language):
        del prefill
        return _extract_transcription(raw), language


@dataclass(slots=True)
class _VibeVoiceBundle:
    model: Any
    processor: Any


class VibeVoiceRuntime:
    """Official Transformers VibeVoice-ASR runtime, kept offline after installation."""

    def __init__(
        self,
        model_dir: Path,
        *,
        device: str | None = None,
        precision: str = "auto",
        threads: int = 0,
        tokenizer_chunk_size: int = 64_000,
    ) -> None:
        if tokenizer_chunk_size <= 0 or tokenizer_chunk_size % 3_200:
            raise ValueError("VibeVoice tokenizer_chunk_size must be a positive multiple of 3200")
        self.model_dir = Path(model_dir)
        self.device = device
        self.precision = precision
        self.threads = threads
        self.tokenizer_chunk_size = tokenizer_chunk_size
        self._bundle: _VibeVoiceBundle | None = None
        self._load_lock = threading.Lock()
        self._inference_lock = threading.Lock()

    @property
    def loaded(self) -> bool:
        return self._bundle is not None

    def describe(self) -> str:
        return f"Transformers/{self.device}" if self.loaded else "unloaded"

    def load(self) -> None:
        with self._load_lock:
            if self.loaded:
                return
            try:
                import torch
                from transformers import AutoProcessor, VibeVoiceAsrForConditionalGeneration

                from ..translation.transformers_causal import load_verified_model

                self.device = self.device or default_torch_device()
                torch.set_num_threads(cpu_threads(self.threads))
                dtype = resolve_dtype(self.device, self.precision)
                processor = AutoProcessor.from_pretrained(
                    str(self.model_dir), local_files_only=True, trust_remote_code=False
                )
                model = load_verified_model(
                    VibeVoiceAsrForConditionalGeneration,
                    self.model_dir,
                    torch_dtype=dtype,
                ).to(self.device).eval()
            except Exception as error:
                self._bundle = None
                raise VibeVoiceUnavailable(
                    f"无法从 {self.model_dir} 加载 VibeVoice-ASR：{type(error).__name__}: {error}"
                ) from error
            self._bundle = _VibeVoiceBundle(model=model, processor=processor)

    @staticmethod
    def _audio(samples) -> np.ndarray:
        audio = np.asarray(samples, dtype=np.float32).reshape(-1)
        if not audio.size:
            return audio
        from scipy.signal import resample_poly

        return np.ascontiguousarray(resample_poly(audio, 3, 2), dtype=np.float32)

    def _transcribe_locked(
        self,
        samples: list[np.ndarray],
        prompts: list[str | None],
    ) -> list[str]:
        import torch

        self.load()
        assert self._bundle is not None
        bundle = self._bundle
        if words := local_hotwords():
            context = ", ".join(words)
            prompts = [f"{context}\n{prefix}" if prefix else context for prefix in prompts]
        inputs = bundle.processor.apply_transcription_request(
            samples if len(samples) > 1 else samples[0],
            prompt=prompts if len(prompts) > 1 else prompts[0],
        )
        dtype = resolve_dtype(self.device or "cpu", self.precision)
        inputs = inputs.to(self.device, dtype)
        input_length = inputs["input_ids"].shape[1]
        with torch.inference_mode():
            output_ids = bundle.model.generate(
                **inputs,
                tokenizer_chunk_size=self.tokenizer_chunk_size,
                max_new_tokens=4_096,
            )
        decoded = bundle.processor.decode(
            output_ids[:, input_length:], return_format="transcription_only"
        )
        if isinstance(decoded, str):
            decoded = [decoded]
        if len(decoded) != len(samples):
            raise VibeVoiceUnavailable("VibeVoice-ASR 返回的转写数量不匹配。")
        return [_extract_transcription(item) for item in decoded]

    def transcribe(
        self,
        samples,
        *,
        prefix: str | None = None,
        language: str | None = None,
    ) -> tuple[str, str | None]:
        audio = self._audio(samples)
        if not audio.size:
            return "", None
        with self._inference_lock:
            return self._transcribe_locked([audio], [prefix])[0], language

    def transcribe_batch(self, samples, *, language: str | None = None):
        arrays = [self._audio(item) for item in samples]
        output: list[tuple[str, str | None]] = [("", None)] * len(arrays)
        indices = [index for index, audio in enumerate(arrays) if audio.size]
        if not indices:
            return output
        with self._inference_lock:
            texts = self._transcribe_locked([arrays[index] for index in indices], [None] * len(indices))
        for index, text in zip(indices, texts):
            output[index] = (text, language)
        return output

    def wait_idle(self) -> None:
        with self._inference_lock:
            pass

    def unload(self) -> None:
        with self._inference_lock:
            with self._load_lock:
                bundle = self._bundle
                self._bundle = None
            del bundle
            gc.collect()
            release_device_cache(self.device)
