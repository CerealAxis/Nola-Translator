"""ONNX translation provider for Optimum sequence-to-sequence packages."""

from __future__ import annotations

import asyncio
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .base import ProviderTranslation
from .madlad import madlad_prompt
from .onnx_causal import execution_provider_candidates
from .transformers_causal import TransformersTranslationRuntime


def _package_directory(model_dir: Path, marker: str) -> Path:
    root = Path(model_dir)
    if (root / marker).is_file():
        return root
    matches = [path.parent for path in root.rglob(marker)]
    if len(matches) != 1:
        raise ValueError(f"Expected one {marker} below {root}, found {len(matches)}")
    return matches[0]


@dataclass(slots=True)
class _OnnxBundle:
    model: Any
    tokenizer: Any


@dataclass(slots=True)
class _OnnxSeq2SeqBundle:
    encoder: Any
    decoder: Any
    tokenizer: Any
    decoder_start_token_id: int
    eos_token_id: int
    backend: str


class OnnxMadladTranslationRuntime(TransformersTranslationRuntime):
    model_label = "MADLAD-400 ONNX sequence-to-sequence"

    def __init__(self, model_dir, *, context_size=8192, max_new_tokens=None, allow_cpu_fallback=True, **options):
        super().__init__(model_dir, **options)
        self.context_size = context_size
        self.max_new_tokens = max_new_tokens
        self.generation_options = {} if max_new_tokens is None else {"max_new_tokens": max_new_tokens}
        self.allow_cpu_fallback = allow_cpu_fallback

    @property
    def execution_backend(self) -> str:
        bundle = self._bundle
        return bundle.backend if isinstance(bundle, _OnnxSeq2SeqBundle) else "unloaded"

    def _create_session(self, path: Path, providers: tuple[str, ...]):
        import onnxruntime as ort

        options = ort.SessionOptions()
        if self.threads > 0:
            options.intra_op_num_threads = self.threads
        if "DmlExecutionProvider" in providers:
            options.enable_mem_pattern = False
            options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        session = ort.InferenceSession(str(path), sess_options=options, providers=list(providers))
        if session.get_providers()[0] != providers[0]:
            raise RuntimeError(f"ONNX execution provider did not start: {providers[0]}")
        if not self.allow_cpu_fallback:
            session.disable_fallback()
        return session

    def _load_bundle(self):
        import onnxruntime as ort
        from tokenizers import Tokenizer

        package = _package_directory(self.model_dir, "encoder_model.onnx")
        candidates = execution_provider_candidates(
            ort.get_available_providers(), self.device or "auto",
            allow_cpu_fallback=self.allow_cpu_fallback,
        )
        failures: list[str] = []
        for providers in candidates:
            try:
                encoder = self._create_session(package / "encoder_model.onnx", providers)
                decoder = self._create_session(package / "decoder_model.onnx", providers)
                generation = json.loads((package / "generation_config.json").read_text(encoding="utf-8"))
                start = generation.get("decoder_start_token_id", 0)
                eos = generation.get("eos_token_id", 1)
                if not isinstance(start, int) or not isinstance(eos, int):
                    raise ValueError("MADLAD ONNX generation ids are invalid")
                return _OnnxSeq2SeqBundle(
                    encoder=encoder,
                    decoder=decoder,
                    tokenizer=Tokenizer.from_file(str(package / "tokenizer.json")),
                    decoder_start_token_id=start,
                    eos_token_id=eos,
                    backend=encoder.get_providers()[0],
                )
            except Exception as error:
                failures.append(f"{providers[0]}: {type(error).__name__}: {error}")
        raise RuntimeError("; ".join(failures) or "No ONNX execution provider is available")

    def _onnx_generate(self, bundle: _OnnxSeq2SeqBundle, text: str, target: str, limit: int) -> str:
        import numpy as np

        encoded = bundle.tokenizer.encode(madlad_prompt(text, target), add_special_tokens=True)
        if len(encoded.ids) > self.context_size:
            raise ValueError("Translation exceeds the model context window")
        input_ids = np.asarray([encoded.ids], dtype=np.int64)
        attention_mask = np.asarray([encoded.attention_mask], dtype=np.int64)
        encoder_inputs = {item.name for item in bundle.encoder.get_inputs()}
        encoder_feed = {
            name: value for name, value in (
                ("input_ids", input_ids), ("attention_mask", attention_mask),
            ) if name in encoder_inputs
        }
        encoder_outputs = bundle.encoder.run(None, encoder_feed)
        hidden = encoder_outputs[0]
        generated = [bundle.decoder_start_token_id]
        decoder_inputs = {item.name for item in bundle.decoder.get_inputs()}
        for _ in range(limit):
            values = {
                "input_ids": np.asarray([generated], dtype=np.int64),
                "encoder_attention_mask": attention_mask,
                "encoder_hidden_states": hidden,
            }
            feeds = {name: value for name, value in values.items() if name in decoder_inputs}
            logits = bundle.decoder.run(["logits"], feeds)[0]
            token = int(np.argmax(np.asarray(logits)[0, -1].astype(np.float32)))
            if token == bundle.eos_token_id:
                return bundle.tokenizer.decode(generated[1:], skip_special_tokens=True).strip()
            generated.append(token)
        raise ValueError("Translation reached the ONNX model output limit")

    def _generate(self, texts: list[str], target: str) -> list[str]:
        self.load()
        bundle = self._bundle
        assert bundle is not None
        if isinstance(bundle, _OnnxSeq2SeqBundle):
            return [self._onnx_generate(bundle, text, target, self.max_new_tokens or self.context_size) for text in texts]
        inputs = bundle.tokenizer([madlad_prompt(text, target) for text in texts], return_tensors="pt", padding=True)
        if inputs["input_ids"].shape[1] > self.context_size:
            raise ValueError("Translation exceeds the model context window")
        output = bundle.model.generate(**inputs, do_sample=False, **self.generation_options)
        return [item.strip() for item in bundle.tokenizer.batch_decode(output, skip_special_tokens=True)]

    def _translate_batch_locked(self, texts, source, target):
        del source
        return self._generate(texts, target)

    def _translate_locked(self, text, source, target):
        del source
        return self._generate([text], target)[0]


class OnnxMadladTranslationProvider:
    name = "onnx-seq2seq"

    def __init__(self, model_dir, **options):
        self.runtime = OnnxMadladTranslationRuntime(model_dir, **options)

    async def translate(self, text, source, target):
        content = await asyncio.to_thread(self.runtime.translate_sync, text, source, target)
        return ProviderTranslation(content, (source, target))

    async def translate_batch(self, texts, source, target):
        results = await asyncio.to_thread(self.runtime.translate_batch_sync, texts, source, target)
        return [ProviderTranslation(content, (source, target)) for content in results]
