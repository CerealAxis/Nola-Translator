"""CrispASR GGUF text translation with bounded, serialized native calls."""
from __future__ import annotations

import asyncio
from pathlib import Path

from ..model_capabilities import normalize
from ..recognition.base import ModelUnavailable
from ..recognition.crisp_asr import CrispAsrRuntime
from .base import ProviderTranslation
CRISP_TRANSLATION_BACKENDS = frozenset({"m2m100-wmt21", "madlad"})
CRISP_TRANSLATION_PROFILES = frozenset({
    "auto", "wmt21-en-x", "wmt21-x-en", "madlad",
})
WMT21_OTHER_LANGUAGES = frozenset({"ha", "is", "ja", "cs", "ru", "zh", "de"})
MADLAD_LANGUAGES = frozenset((
    "af am ar as az ba be bg bn bo br bs ca ceb ckb cs cy da de el en eo es et eu fa ff fi "
    "fr fy ga gd gl gu ha he hi hr ht hu hy id ig ilo is it ja jv ka kk km kn ko ku ky lb lg "
    "ln lo lt lv mg mk ml mn mr ms mt my ne nl nn no oc or pa pl ps pt ro ru sa sd si sk sl "
    "so sq sr ss su sv sw ta te tg th tk tl tn tr tt ug uk ur uz vi war wo xh yi yo zh zh-Hant zu"
).split())
_MADLAD_BACKEND_LANGUAGES = frozenset(
    "fil" if code == "tl" else "zh_Hant" if code == "zh-Hant" else code
    for code in MADLAD_LANGUAGES
)
_PROFILE_BACKENDS = {
    "auto": None,
    "wmt21-en-x": "m2m100-wmt21",
    "wmt21-x-en": "m2m100-wmt21",
    "madlad": "madlad",
}


class UnsupportedLanguagePair(ValueError):
    def __init__(self, source: str, target: str, profile: str) -> None:
        super().__init__(
            f"CrispASR {profile} 不支持的语言方向：source={source} target={target}"
        )
        self.source = source
        self.target = target
        self.profile = profile


def backend_for_profile(profile: str) -> str | None:
    try:
        return _PROFILE_BACKENDS[profile]
    except KeyError as error:
        raise ValueError(f"Unsupported CrispASR translation profile: {profile}") from error


def _language_code(code: str) -> str | None:
    if not isinstance(code, str) or not code.strip() or "\0" in code:
        return None
    value = normalize(code)
    if value == "zh-Hant":
        return "zh"
    value = value.partition("-")[0]
    return value if value and value != "auto" else None


def _profile_language_code(profile: str, code: str) -> str | None:
    if profile != "madlad":
        return _language_code(code)
    if not isinstance(code, str) or not code.strip() or "\0" in code:
        return None
    value = normalize(code)
    if value == "zh-Hant":
        return "zh_Hant"
    if value == "tl":
        return "fil"
    value = value.partition("-")[0]
    return value if value and value != "auto" else None


def _source_supported(profile: str, code: str | None) -> bool:
    if not code:
        return False
    if profile == "wmt21-en-x":
        return code == "en"
    if profile == "wmt21-x-en":
        return code in WMT21_OTHER_LANGUAGES
    if profile == "madlad":
        return code in _MADLAD_BACKEND_LANGUAGES
    return profile == "auto"


def _target_supported(profile: str, code: str | None) -> bool:
    if not code:
        return False
    if profile == "wmt21-en-x":
        return code in WMT21_OTHER_LANGUAGES
    if profile == "wmt21-x-en":
        return code == "en"
    if profile == "madlad":
        return code in _MADLAD_BACKEND_LANGUAGES
    return profile == "auto"


def _normalize_pair(profile: str, source: str, target: str) -> tuple[str, str]:
    backend_for_profile(profile)
    source_code = _profile_language_code(profile, source)
    target_code = _profile_language_code(profile, target)
    if not _source_supported(profile, source_code) or not _target_supported(profile, target_code):
        raise UnsupportedLanguagePair(source, target, profile)
    assert source_code is not None and target_code is not None
    return source_code, target_code


def validate_session_languages(
    profile: str, source: str | None, targets: list[str]
) -> list[str]:
    """Return unsupported application language codes before opening a session."""
    backend_for_profile(profile)
    unsupported: list[str] = []
    source_is_auto = source is None or source.strip().casefold() == "auto"
    if source_is_auto:
        unsupported.append("auto")
    elif not _source_supported(profile, _profile_language_code(profile, source)):
        unsupported.append(source)
    for target in targets:
        if not _target_supported(profile, _profile_language_code(profile, target)):
            unsupported.append(target)
    return list(dict.fromkeys(unsupported))


def _validated_text(text: str) -> str:
    if not isinstance(text, str) or not text.strip():
        raise ValueError("Translation text must not be empty")
    if "\0" in text:
        raise ValueError("Translation text must not contain NUL bytes")
    return text


def _validated_max_tokens(max_tokens: int | None) -> int | None:
    if max_tokens is None:
        return None
    if isinstance(max_tokens, bool) or not isinstance(max_tokens, int):
        raise TypeError("max_tokens must be an integer")
    if not 1 <= max_tokens <= 2**31 - 1:
        raise ValueError("max_tokens must fit a positive native int")
    return max_tokens


def _native_language_code(code: str) -> str | None:
    if not isinstance(code, str) or not code.strip() or "\0" in code:
        return None
    value = code.strip()
    return value if value.casefold() != "auto" else None


class CrispTranslationRuntime(CrispAsrRuntime):
    """Use CrispASR's safe loader and serialize calls into one native session."""

    def __init__(
        self,
        model_path: Path,
        *,
        backend: str | None = None,
        threads: int = 4,
        use_acceleration: bool = False,
        allow_cpu_fallback: bool = True,
    ) -> None:
        if backend is not None and backend not in CRISP_TRANSLATION_BACKENDS:
            raise ValueError(f"Unsupported CrispASR translation backend: {backend}")
        super().__init__(
            model_path,
            backend=backend,
            threads=threads,
            use_acceleration=use_acceleration,
            allow_cpu_fallback=allow_cpu_fallback,
        )

    def _translate_loaded(
        self, text: str, source: str, target: str, max_tokens: int | None
    ) -> str:
        session = self._session
        if session is None:
            raise ModelUnavailable("CrispASR translation session is not loaded")
        options = {} if max_tokens is None else {"max_tokens": max_tokens}
        result = session.translate_text(text, source, target, **options)
        if not isinstance(result, str) or not result.strip():
            raise RuntimeError("CrispASR returned an empty translation")
        return result.strip()

    def translate_sync(
        self,
        text: str,
        source: str,
        target: str,
        *,
        max_tokens: int | None = None,
    ) -> str:
        text = _validated_text(text)
        source = _native_language_code(source) or ""
        target = _native_language_code(target) or ""
        if not source or not target:
            raise ValueError("CrispASR translation requires source and target language codes")
        max_tokens = _validated_max_tokens(max_tokens)
        self.load()
        with self._lock:
            return self._translate_loaded(text, source, target, max_tokens)

    def translate_batch_sync(
        self,
        texts: list[str],
        source: str,
        target: str,
        *,
        max_tokens: int | None = None,
    ) -> list[str]:
        if not texts:
            return []
        checked = [_validated_text(text) for text in texts]
        source = _native_language_code(source) or ""
        target = _native_language_code(target) or ""
        if not source or not target:
            raise ValueError("CrispASR translation requires source and target language codes")
        max_tokens = _validated_max_tokens(max_tokens)
        self.load()
        with self._lock:
            return [
                self._translate_loaded(text, source, target, max_tokens)
                for text in checked
            ]


class CrispTranslationProvider:
    name = "crisp-mt"

    def __init__(
        self,
        model_path: Path,
        *,
        profile: str = "auto",
        max_tokens: int | None = None,
        **runtime_options,
    ) -> None:
        self.profile = profile
        self.max_tokens = _validated_max_tokens(max_tokens)
        self.runtime = CrispTranslationRuntime(
            model_path,
            backend=backend_for_profile(profile),
            **runtime_options,
        )

    async def translate(
        self, text: str, source: str, target: str
    ) -> ProviderTranslation:
        source_code, target_code = _normalize_pair(self.profile, source, target)
        content = await asyncio.to_thread(
            self.runtime.translate_sync,
            text,
            source_code,
            target_code,
            max_tokens=self.max_tokens,
        )
        return ProviderTranslation(content, (source, target))

    async def translate_batch(
        self, texts: list[str], source: str, target: str
    ) -> list[ProviderTranslation]:
        source_code, target_code = _normalize_pair(self.profile, source, target)
        results = await asyncio.to_thread(
            self.runtime.translate_batch_sync,
            texts,
            source_code,
            target_code,
            max_tokens=self.max_tokens,
        )
        return [ProviderTranslation(content, (source, target)) for content in results]
