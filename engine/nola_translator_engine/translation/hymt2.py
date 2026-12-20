"""Local Hy-MT2 translation provider: official prompt construction and language validation."""

from __future__ import annotations

import asyncio

from ..hub import HYMT2_LANGUAGES
from .base import ProviderTranslation
from .llama_server import LlamaServerManager
from ..backend.glossary import active_glossary

# Keep prompt names aligned with the adapter's official model capability table.
SUPPORTED_LANGUAGES: dict[str, str] = HYMT2_LANGUAGES

# Use the separate official 7B template to avoid depending on an embedded GGUF template
# or llama.cpp's ChatML fallback, whose role delimiters are different training tokens.
# Source: https://huggingface.co/tencent/Hy-MT2-7B/blob/f1f6b69/chat_template.jinja
HYMT2_7B_CHAT_TEMPLATE = (
    "{% set ns = namespace(has_head=true) %}{% set loop_messages = messages %}"
    "{% for message in loop_messages %}{% set content = message['content'] %}"
    "{% if loop.index0 == 0 %}{% if content == '' %}{% set ns.has_head = false %}"
    "{% elif message['role'] == 'system' %}{% set content = '<|startoftext|>' + content + '<|extra_4|>' %}"
    "{% endif %}{% endif %}{% if message['role'] == 'user' %}"
    "{% if loop.index0 == 1 and ns.has_head %}{% set content = content + '<|extra_0|>' %}"
    "{% else %}{% set content = '<|startoftext|>' + content + '<|extra_0|>' %}{% endif %}"
    "{% elif message['role'] == 'assistant' %}{% set content = content + '<|eos|>' %}"
    "{% endif %}{{ content }}{% endfor %}"
)

_CASEFOLD_INDEX = {code.casefold(): code for code in SUPPORTED_LANGUAGES}
_TRADITIONAL_ZH_SUFFIXES = {"tw", "hk", "mo"}


class UnsupportedLanguagePair(ValueError):
    """A language pair the selected Hy-MT model does not support."""

    def __init__(self, source: str, target: str, family: str = "Hy-MT2") -> None:
        super().__init__(f"{family} 不支持的语言：source={source} target={target}")
        self.source = source
        self.target = target


def _normalize_language_code(code: str) -> str | None:
    """Normalize a language code to a key in the support table (aliases like zh-CN/fil included); None when unknown."""
    raw = code.strip()
    if not raw:
        return None
    folded = raw.casefold()
    matched = _CASEFOLD_INDEX.get(folded)
    if matched is not None:
        return matched
    primary, _, rest = folded.partition("-")
    if primary == "zh":
        # zh-Hant / zh-TW / zh-HK / zh-MO → traditional; every other zh-* → zh (simplified).
        if "hant" in rest.split("-") or rest in _TRADITIONAL_ZH_SUFFIXES:
            return "zh-Hant"
        return "zh"
    if folded == "fil":
        # the Qwen family spells Filipino `fil`; the official table uses tl.
        return "tl"
    return _CASEFOLD_INDEX.get(primary)


def is_supported(code: str) -> bool:
    """Whether a language code is in the Hy-MT2 support table (aliases included)."""
    return _normalize_language_code(code) is not None


def validate_session_languages(source: str | None, targets: list[str]) -> list[str]:
    """Pre-session check returning the unsupported codes; a source of None/'auto' skips the source check."""
    unsupported: list[str] = []
    if source is not None and source.strip().casefold() != "auto":
        if _normalize_language_code(source) is None:
            unsupported.append(source)
    for target in targets:
        if _normalize_language_code(target) is None:
            unsupported.append(target)
    return list(dict.fromkeys(unsupported))


class HyMt2TranslationProvider:
    """Local Hy-MT2 translation provider backed by llama-server."""

    name = "hymt2"

    def __init__(self, manager: LlamaServerManager, *, languages: dict[str, str] | None = None,
                 name: str = "hymt2") -> None:
        self.manager = manager
        self.languages = languages if languages is not None else SUPPORTED_LANGUAGES
        self.name = name

    def _messages(self, text: str, source: str, target: str) -> list[dict]:
        from ..model_capabilities import normalize
        if self.name == "translategemma":
            from .translategemma import prompt
            return [{"role": "user", "content": prompt(text, source, target)}]
        source_key = next((code for code in self.languages if normalize(code) == normalize(source)), None)
        target_key = next((code for code in self.languages if normalize(code) == normalize(target)), None)
        if source_key is None or target_key is None:
            raise UnsupportedLanguagePair(source, target, "Hy-MT3" if self.name == "hymt3" else "Hy-MT2")
        # Hy-MT2's official examples place the instruction and text in one user message.
        # The official Chinese template keeps Cantonese distinct from Standard Written Chinese
        # more reliably than the English template in local Q4_K_M inference checks.
        return [{"role": "user", "content": translation_prompt(text, normalize(target_key), self.languages[target_key])}]

    async def translate_batch(
        self, texts: list[str], source: str, target: str, *, timeout_s: float | None = 120,
    ) -> list[ProviderTranslation]:
        results = await asyncio.to_thread(
            self.manager.chat_batch_sync, [self._messages(text, source, target) for text in texts], timeout_s=timeout_s,
        )
        return [ProviderTranslation(content, (source, target)) for content in results]

    async def translate(
        self, text: str, source: str, target: str, *, timeout_s: float | None = 180, max_tokens: int | None = None,
    ) -> ProviderTranslation:
        content = await asyncio.to_thread(
            self.manager.chat_sync, self._messages(text, source, target), timeout_s=timeout_s, max_tokens=max_tokens,
        )
        return ProviderTranslation(content, (source, target))


def translation_prompt(text: str, code: str, target_name: str) -> str:
    terms = active_glossary.get()
    if code in ("zh", "yue") or "参考下面的翻译：" in terms:
        language = {"yue": "粤语", "zh": "简体中文", "en": "英语"}.get(code, target_name)
        return f"{terms}将以下文本翻译为{language}，注意只需要输出翻译后的结果，不要额外解释：\n\n{text}"
    return (f"{terms}Translate the following text into {target_name}. "
            "Note that you should only output the translated result "
            f"without any additional explanation:\n{text}")
