"""MADLAD-400 prompt protocol for the PyTorch sequence-to-sequence loader."""

from __future__ import annotations

import asyncio

from ..model_capabilities import normalize
from .base import ProviderTranslation
from .transformers_causal import Seq2SeqTranslationRuntime


_LANGUAGE_ALIASES = {"tl": "fil", "zh-Hant": "zh_Hant"}


def madlad_language_code(language: str) -> str:
    code = normalize(language)
    if code == "auto":
        raise ValueError("MADLAD-400 requires an explicit target language")
    return _LANGUAGE_ALIASES.get(code, code.partition("-")[0])


def madlad_prompt(text: str, target: str) -> str:
    return f"<2{madlad_language_code(target)}> {text}"


class MadladTranslationRuntime(Seq2SeqTranslationRuntime):
    model_label = "MADLAD-400 Transformers"

    def _generate(self, texts: list[str], target: str) -> list[str]:
        import torch

        self.load()
        bundle = self._bundle
        assert bundle is not None
        inputs = bundle.tokenizer(
            [madlad_prompt(text, target) for text in texts],
            return_tensors="pt",
            padding=True,
        )
        inputs = {
            key: value.to(self.device) if hasattr(value, "to") else value
            for key, value in inputs.items()
        }
        if inputs["input_ids"].shape[1] > self.context_size:
            raise ValueError("Translation exceeds the model context window")
        with torch.inference_mode():
            output = bundle.model.generate(
                **inputs,
                do_sample=False,
                **self.generation_options,
            )
        return [item.strip() for item in bundle.tokenizer.batch_decode(output, skip_special_tokens=True)]

    def _translate_batch_locked(self, texts, source, target):
        del source
        return self._generate(texts, target)

    def _translate_locked(self, text, source, target):
        del source
        return self._generate([text], target)[0]


class MadladTranslationProvider:
    name = "madlad-transformers"

    def __init__(self, model_dir, **options):
        self.runtime = MadladTranslationRuntime(model_dir, **options)

    async def translate(self, text, source, target):
        content = await asyncio.to_thread(self.runtime.translate_sync, text, source, target)
        return ProviderTranslation(content, (source, target))

    async def translate_batch(self, texts, source, target):
        results = await asyncio.to_thread(self.runtime.translate_batch_sync, texts, source, target)
        return [ProviderTranslation(content, (source, target)) for content in results]
