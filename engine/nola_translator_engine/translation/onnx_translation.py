"""ONNX translation providers for ORT GenAI causal and Optimum seq2seq packages."""

from __future__ import annotations

import asyncio
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from ..backend.glossary import active_glossary
from ..model_capabilities import normalize
from ..models.hymt3_catalog import HYMT3_LANGUAGE_NAMES
from .base import ProviderTranslation
from .index_translate_languages import LANGUAGE_NAMES
from .madlad import madlad_prompt
from .onnx_causal import execution_provider_candidates, render_hymt3_chat
from .transformers_causal import TransformersTranslationRuntime


def _package_directory(model_dir: Path, marker: str) -> Path:
    root = Path(model_dir)
    if (root / marker).is_file():
        return root
    matches = [path.parent for path in root.rglob(marker)]
    if len(matches) != 1:
        raise ValueError(f"Expected one {marker} below {root}, found {len(matches)}")
    return matches[0]


def _causal_prompt(tokenizer: Any, text: str, target: str) -> str:
    prompt = _causal_instruction(text, target)
    if tokenizer.chat_template:
        return tokenizer.apply_chat_template(
            [{"role": "user", "content": prompt}],
            tokenize=False,
            add_generation_prompt=True,
            enable_thinking=False,
        )
    return prompt + "\n"


def _causal_instruction(text: str, target: str) -> str:
    target_code = normalize(target)
    target_name = HYMT3_LANGUAGE_NAMES.get(target_code) or LANGUAGE_NAMES.get(target_code, target)
    return (
        f"Translate the following text into {target_name}. Only output the translation:"
        f"{active_glossary.get()}\n{text}"
    )


@dataclass(slots=True)
class _OnnxBundle:
    model: Any
    tokenizer: Any
    api: Any = None
    chat_template: str = ""


@dataclass(slots=True)
class _OnnxSeq2SeqBundle:
    encoder: Any
    decoder: Any
    tokenizer: Any
    decoder_start_token_id: int
    eos_token_id: int
    backend: str


class OnnxGenAiTranslationRuntime(TransformersTranslationRuntime):
    model_label = "ONNX Runtime GenAI translation"

    def __init__(self, model_dir, *, context_size=2048, **options):
        super().__init__(model_dir, **options)
        self.context_size = context_size

    def _load_bundle(self):
        import onnxruntime_genai as og
        from tokenizers import Tokenizer

        package = _package_directory(self.model_dir, "genai_config.json")
        return _OnnxBundle(
            model=og.Model(str(package)),
            tokenizer=Tokenizer.from_file(str(package / "tokenizer.json")),
            api=og,
            chat_template=(package / "chat_template.jinja").read_text(encoding="utf-8"),
        )

    def _generate(self, text: str, target: str) -> str:
        self.load()
        bundle = self._bundle
        assert bundle is not None
        if bundle.chat_template:
            import numpy as np

            rendered = render_hymt3_chat(bundle.chat_template, _causal_instruction(text, target))
            input_ids = np.asarray(
                bundle.tokenizer.encode(rendered, add_special_tokens=False).ids,
                dtype="int32",
            )
        else:
            rendered = _causal_prompt(bundle.tokenizer, text, target)
            input_ids = bundle.tokenizer(
                rendered,
                return_tensors="np",
                add_special_tokens=False,
            )["input_ids"].astype("int32")[0]
        max_length = min(self.context_size, len(input_ids) + 512)
        if max_length - len(input_ids) < 32:
            raise ValueError("Translation input exceeds the ONNX model context window")
        params = bundle.api.GeneratorParams(bundle.model)
        params.set_search_options(max_length=max_length, do_sample=False)
        generator = bundle.api.Generator(bundle.model, params)
        generator.append_tokens(input_ids)
        generated: list[int] = []
        while not generator.is_done():
            generator.generate_next_token()
            generated.extend(int(token) for token in generator.get_next_tokens())
        return bundle.tokenizer.decode(generated, skip_special_tokens=True).strip()

    def _translate_batch_locked(self, texts, source, target):
        del source
        return [self._generate(text, target) for text in texts]

    def _translate_locked(self, text, source, target):
        del source
        return self._generate(text, target)


class OnnxGenAiTranslationProvider:
    name = "onnx-genai"

    def __init__(self, model_dir, **options):
        self.runtime = OnnxGenAiTranslationRuntime(model_dir, **options)

    async def translate(self, text, source, target):
        content = await asyncio.to_thread(self.runtime.translate_sync, text, source, target)
        return ProviderTranslation(content, (source, target))

    async def translate_batch(self, texts, source, target):
        results = await asyncio.to_thread(self.runtime.translate_batch_sync, texts, source, target)
        return [ProviderTranslation(content, (source, target)) for content in results]


class OnnxMadladTranslationRuntime(TransformersTranslationRuntime):
    model_label = "MADLAD-400 ONNX sequence-to-sequence"

    def __init__(self, model_dir, *, context_size=2048, allow_cpu_fallback=True, **options):
        super().__init__(model_dir, **options)
        self.context_size = context_size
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
        return ort.InferenceSession(str(path), sess_options=options, providers=list(providers))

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

    @staticmethod
    def _onnx_generate(bundle: _OnnxSeq2SeqBundle, text: str, target: str, limit: int) -> str:
        import numpy as np

        encoded = bundle.tokenizer.encode(madlad_prompt(text, target), add_special_tokens=True)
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
            return [self._onnx_generate(bundle, text, target, min(512, self.context_size)) for text in texts]
        inputs = bundle.tokenizer([madlad_prompt(text, target) for text in texts], return_tensors="pt", padding=True)
        output = bundle.model.generate(**inputs, max_new_tokens=min(512, self.context_size), do_sample=False)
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
