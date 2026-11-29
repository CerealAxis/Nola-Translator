"""Fun-ASR Nano inference through sherpa-onnx's offline recognizer."""
from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np

from .base import ModelUnavailable
from .sensevoice_runtime import FUN_ASR_LANGUAGE_PROMPTS
from .sensevoice_sherpa import SAMPLE_RATE, SenseVoiceSherpaRuntime
from ..compute import cpu_threads


class FunAsrSherpaUnavailable(ModelUnavailable):
    pass


class FunAsrSherpaRuntime(SenseVoiceSherpaRuntime):
    def _files(self) -> tuple[Path, Path, Path, Path]:
        def first_existing(names: tuple[str, ...]) -> Path:
            return next(
                (self.model_dir / name for name in names if (self.model_dir / name).is_file()),
                self.model_dir / names[0],
            )

        embedding = first_existing(("embedding.int8.onnx", "embedding.onnx"))
        encoder_adaptor = first_existing(
            ("encoder_adaptor.int8.onnx", "encoder_adaptor.onnx")
        )
        llm = first_existing(("llm.int8.onnx", "llm.fp16.onnx", "llm.fp32.onnx"))
        tokenizer = self.model_dir / "Qwen3-0.6B"
        required = [
            embedding,
            encoder_adaptor,
            llm,
            tokenizer / "merges.txt",
            tokenizer / "tokenizer.json",
            tokenizer / "vocab.json",
        ]
        if llm.name == "llm.fp32.onnx":
            required.append(self.model_dir / "llm.fp32.data")
        missing = [
            path.relative_to(self.model_dir).as_posix()
            for path in required
            if not path.is_file()
        ]
        if not tokenizer.is_dir():
            missing.append("Qwen3-0.6B")
        if missing:
            raise FunAsrSherpaUnavailable(
                f"Fun-ASR Nano sherpa-onnx 模型文件缺失：{', '.join(dict.fromkeys(missing))}"
            )
        return encoder_adaptor, llm, embedding, tokenizer

    def load(self) -> None:
        with self._load_lock:
            if self.loaded:
                return
            encoder_adaptor, llm, embedding, tokenizer = self._files()
            try:
                import sherpa_onnx
            except ImportError as error:
                raise FunAsrSherpaUnavailable("未安装 sherpa-onnx 运行组件。") from error
            try:
                self._recognizer = sherpa_onnx.OfflineRecognizer.from_funasr_nano(
                    encoder_adaptor=str(encoder_adaptor),
                    llm=str(llm),
                    embedding=str(embedding),
                    tokenizer=str(tokenizer),
                    num_threads=cpu_threads(self.threads),
                    sample_rate=SAMPLE_RATE,
                    feature_dim=80,
                    provider=self.provider,
                    language="",
                    itn=True,
                )
            except Exception as error:
                self._recognizer = None
                raise FunAsrSherpaUnavailable(
                    f"sherpa-onnx 无法加载 Fun-ASR Nano：{error}"
                ) from error

    def _stream(self, audio: np.ndarray, language: str | None) -> tuple[Any, str | None]:
        stream = self._recognizer.create_stream()
        requested = (language or "").strip().lower()
        prompt = FUN_ASR_LANGUAGE_PROMPTS.get(requested)
        if prompt:
            stream.set_option("language", prompt)
        stream.accept_waveform(SAMPLE_RATE, np.ascontiguousarray(audio))
        return stream, requested if prompt else None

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
            stream, requested = self._stream(audio, language)
            self._recognizer.decode_stream(stream)
            return self._result(stream, requested)

    def transcribe_batch(self, samples, *, language: str | None = None):
        arrays = [np.asarray(item, dtype=np.float32).reshape(-1) for item in samples]
        output: list[tuple[str, str | None]] = [("", None)] * len(arrays)
        indices = [index for index, audio in enumerate(arrays) if audio.size]
        if not indices:
            return output
        with self._inference_lock:
            self.load()
            prepared = [self._stream(arrays[index], language) for index in indices]
            self._recognizer.decode_streams([stream for stream, _ in prepared])
            for index, (stream, requested) in zip(indices, prepared):
                output[index] = self._result(stream, requested)
        return output
