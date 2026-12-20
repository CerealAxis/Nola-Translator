"""Index-Translate text inference using the official no-thinking user prompt."""

from __future__ import annotations

import asyncio
from typing import Any

from .base import ProviderTranslation, revision_context
from .llama_server import LlamaServerManager
from .network import JsonRequester, OpenAICompatibleProvider, _post_json
from .index_translate_languages import LANGUAGE_NAMES
from ..model_capabilities import normalize
from ..compute import cpu_threads, resolve_dtype
from .transformers_causal import CausalTranslationRuntime, _Bundle
from ..backend.glossary import active_glossary

PUBLIC_ENDPOINT = "https://index-translate.bilibili.com/v1"
PUBLIC_MODEL = "Index-Translate-35B-A3B"

def prompt_header(source: str, target: str, *, constrained: bool = False) -> str:
    source, target = normalize(source), normalize(target)
    if target not in LANGUAGE_NAMES:
        raise ValueError(f"Index-Translate 不支持的目标语言：{target}")
    # The recognizer's primary-language hint need not cover every language in mixed speech.
    # An unmapped hint uses the official auto-source form instead of inventing a language name.
    source_name = LANGUAGE_NAMES.get(source, "")
    language = "简体中文" if target == "zh" else LANGUAGE_NAMES[target]
    if constrained:
        return f"请将以下{source_name}文本翻译成{language}，并且严格遵循所有约束要求。"
    return f"请将以下{source_name}文本翻译为{language}，直接输出翻译结果，不要进行任何解释。"


def _compose(header: str, text: str, constraints: str) -> str:
    text = (revision_context(text) or {}).get("currentSource", text).strip()
    if constraints:
        return f"{header}\n\n【源文】\n{text}\n\n【约束要求】\n{constraints}\n\n只输出译文，不要有任何额外说明。"
    return f"{header}\n\n{text}"


def index_prompt(text: str, source: str, target: str) -> str:
    constraints = active_glossary.get()
    return _compose(prompt_header(source, target, constrained=bool(constraints)), text, constraints)


class IndexTranslatePublicProvider(OpenAICompatibleProvider):
    """Index-Translate protocol with no cloud API credential."""

    name = "index-translate"
    label = "Index-Translate"

    def __init__(self, *, requester: JsonRequester = _post_json, endpoint: str = PUBLIC_ENDPOINT, model: str = PUBLIC_MODEL) -> None:
        super().__init__(endpoint=endpoint, model=model,
                         context_window=32768, max_output_tokens=1024, requester=requester)

    def _system_prompt(self, source: str, target: str) -> str:
        return prompt_header(source, target, constrained=bool(self.constraints))

    def _headers(self) -> dict[str, str]:
        # Match the official reference client's public-service identification header.
        return {"User-Agent": "Index-Translate-Client/1.0"}

    constraints = ""

    def _prompt_overhead(self, system: str) -> int:
        return super()._prompt_overhead(_compose(system, "", self.constraints))

    def _payload(self, text: str, system: str) -> dict[str, Any]:
        return {
            "model": self.model,
            "messages": [{"role": "user", "content": _compose(system, text, self.constraints)}],
            "temperature": 0,
            "max_tokens": self._output_token_limit(text, system),
            "chat_template_kwargs": {"enable_thinking": False},
        }


class IndexTranslateLocalProvider:
    name = "index-translate-local"

    def __init__(self, manager: LlamaServerManager) -> None:
        self.manager = manager

    async def translate_batch(
        self, texts: list[str], source: str, target: str, *, timeout_s: float | None = 120,
    ) -> list[ProviderTranslation]:
        messages = [[{"role": "user", "content": index_prompt(text, source, target)}] for text in texts]
        contents = await asyncio.to_thread(self.manager.chat_batch_sync, messages, timeout_s=timeout_s,
            chat_template_kwargs={"enable_thinking": False})
        return [ProviderTranslation(content, (source, target)) for content in contents]

    async def translate(
        self, text: str, source: str, target: str, *, timeout_s: float | None = 10, max_tokens: int | None = None,
    ) -> ProviderTranslation:
        messages = [{"role": "user", "content": index_prompt(text, source, target)}]
        content = await asyncio.to_thread(self.manager.chat_sync, messages, timeout_s=timeout_s,
            chat_template_kwargs={"enable_thinking": False}, max_tokens=max_tokens)
        return ProviderTranslation(content, (source, target))


class IndexTranslateTransformersRuntime(CausalTranslationRuntime):
    """Official Index-Translate safetensors through Transformers' multimodal model API.

    The text-only task still uses the model's processor and Qwen3.5 chat template. The loader
    is intentionally separate from the generic causal adapter: these checkpoints declare
    Qwen3_5ForConditionalGeneration, not AutoModelForCausalLM.
    """

    model_label = "Index-Translate PyTorch"

    def _load_bundle(self):
        import torch
        from transformers import AutoConfig, AutoModelForMultimodalLM, AutoProcessor

        self.device = self.device or "cpu"
        torch.set_num_threads(cpu_threads(self.threads))
        path = str(self.model_dir)
        local_options = {"local_files_only": True, "trust_remote_code": False}
        config = AutoConfig.from_pretrained(path, **local_options)
        quantization = getattr(config, "quantization_config", None)
        # Decompressed CPU weights retain the checkpoint's dtype.
        if (self.device == "cpu" and isinstance(quantization, dict)
                and quantization.get("quant_method") == "compressed-tensors"):
            dtype = "auto"
        else:
            dtype = resolve_dtype(self.device, self.precision)
        processor = AutoProcessor.from_pretrained(path, **local_options)
        model = AutoModelForMultimodalLM.from_pretrained(
            path, config=config, dtype=dtype, **local_options,
        ).to(self.device).eval()
        return _Bundle(model=model, tokenizer=processor)

    def _translate_batch_locked(self, texts, source, target):
        import torch

        self.load()
        bundle = self._bundle
        tokenizer = bundle.tokenizer.tokenizer
        previous_padding = tokenizer.padding_side
        try:
            tokenizer.padding_side = "left"
            conversations = [[{"role": "user", "content": index_prompt(text, source, target)}] for text in texts]
            inputs = bundle.tokenizer.apply_chat_template(conversations, tokenize=True, add_generation_prompt=True,
                enable_thinking=False, return_tensors="pt", return_dict=True, padding=True).to(self.device)
            count = inputs["input_ids"].shape[1]
            limit = min(self.context_size, getattr(bundle.model.config, "max_position_embeddings", self.context_size))
            output_tokens = min(self.max_new_tokens or limit, limit - count)
            if output_tokens < 1:
                raise ValueError("Translation batch exceeds the model context window")
            with torch.inference_mode():
                output = bundle.model.generate(**inputs, max_new_tokens=output_tokens, do_sample=False)
            generated = output[:, count:]
            if generated.shape[1] >= output_tokens:
                raise ValueError("Translation batch reached the output limit")
            return [item.strip().removeprefix("<think>").split("</think>", 1)[-1].strip()
                for item in bundle.tokenizer.batch_decode(generated, skip_special_tokens=True)]
        finally:
            tokenizer.padding_side = previous_padding

    def _translate_locked(self, text, source, target):
        import torch

        self.load()
        bundle = self._bundle
        assert bundle is not None
        prompt = index_prompt(text, source, target)
        inputs = bundle.tokenizer.apply_chat_template(
            [{"role": "user", "content": prompt}],
            tokenize=True, add_generation_prompt=True, enable_thinking=False,
            return_tensors="pt", return_dict=True,
        ).to(self.device)
        input_count = inputs["input_ids"].shape[1]
        context_limit = min(
            self.context_size,
            getattr(bundle.model.config, "max_position_embeddings", self.context_size),
        )
        output_tokens = min(self.max_new_tokens or context_limit, context_limit - input_count)
        if output_tokens < 1:
            raise ValueError("翻译原文超过模型上下文长度，请缩短原文或增大上下文窗口。")
        with torch.inference_mode():
            output = bundle.model.generate(**inputs, max_new_tokens=output_tokens, do_sample=False)
        generated = output[:, input_count:]
        if generated.shape[1] >= output_tokens:
            raise ValueError("翻译达到输出上限，请缩短原文或增大上下文窗口。")
        result = bundle.tokenizer.batch_decode(generated, skip_special_tokens=True)[0].strip()
        return result.removeprefix("<think>").split("</think>", 1)[-1].strip()


class IndexTranslateTransformersProvider:
    name = "index-translate-transformers"

    def __init__(self, model_dir, **options) -> None:
        self.runtime = IndexTranslateTransformersRuntime(model_dir, **options)

    async def translate(self, text: str, source: str, target: str) -> ProviderTranslation:
        content = await asyncio.to_thread(self.runtime.translate_sync, text, source, target)
        return ProviderTranslation(content, (source, target))

    async def translate_batch(self, texts: list[str], source: str, target: str) -> list[ProviderTranslation]:
        results = await asyncio.to_thread(self.runtime.translate_batch_sync, texts, source, target)
        return [ProviderTranslation(content, (source, target)) for content in results]
