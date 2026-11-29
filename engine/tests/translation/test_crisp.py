from __future__ import annotations

from pathlib import Path

import pytest

from nola_translator_engine.translation.crisp import (
    CrispTranslationProvider,
    CrispTranslationRuntime,
    UnsupportedLanguagePair,
    backend_for_profile,
    validate_session_languages,
)


class FakeSession:
    def __init__(self, results: list[object]) -> None:
        self.results = iter(results)
        self.calls: list[tuple[str, str, str, int]] = []

    def translate_text(
        self, text: str, source: str, target: str, *, max_tokens: int
    ) -> object:
        self.calls.append((text, source, target, max_tokens))
        return next(self.results)


class FakeRuntime:
    def __init__(self, results: list[str]) -> None:
        self.results = results
        self.calls: list[tuple] = []

    def translate_sync(
        self, text: str, source: str, target: str, *, max_tokens: int
    ) -> str:
        self.calls.append((text, source, target, max_tokens))
        return self.results[0]

    def translate_batch_sync(
        self, texts: list[str], source: str, target: str, *, max_tokens: int
    ) -> list[str]:
        self.calls.append((texts, source, target, max_tokens))
        return self.results


def _loaded_runtime(tmp_path: Path, results: list[object]) -> tuple[CrispTranslationRuntime, FakeSession]:
    model = tmp_path / "model.gguf"
    model.write_bytes(b"gguf")
    runtime = CrispTranslationRuntime(model)
    session = FakeSession(results)
    runtime._session = session
    return runtime, session


def _provider(profile: str, runtime: FakeRuntime) -> CrispTranslationProvider:
    provider = CrispTranslationProvider.__new__(CrispTranslationProvider)
    provider.profile = profile
    provider.max_tokens = 384
    provider.runtime = runtime  # type: ignore[assignment]
    return provider


def test_runtime_reuses_crisp_loader_options(tmp_path: Path) -> None:
    runtime = CrispTranslationRuntime(
        tmp_path / "model.gguf",
        backend="madlad",
        threads=0,
        use_acceleration=True,
        allow_cpu_fallback=False,
    )
    assert runtime.backend == "madlad"
    assert runtime.threads == 1
    assert runtime.use_acceleration is True
    assert runtime.allow_cpu_fallback is False


def test_runtime_calls_session_translate_text_and_strips_output(tmp_path: Path) -> None:
    runtime, session = _loaded_runtime(tmp_path, ["  你好  "])

    result = runtime.translate_sync("hello", "en", "zh", max_tokens=256)

    assert result == "你好"
    assert session.calls == [("hello", "en", "zh", 256)]


def test_runtime_translates_batch_in_order_under_one_session(tmp_path: Path) -> None:
    runtime, session = _loaded_runtime(tmp_path, ["一", "二"])

    result = runtime.translate_batch_sync(["one", "two"], "en", "zh")

    assert result == ["一", "二"]
    assert session.calls == [
        ("one", "en", "zh", 512),
        ("two", "en", "zh", 512),
    ]


@pytest.mark.parametrize("value", ["", "  ", "bad\0text"])
def test_runtime_rejects_unsafe_text(tmp_path: Path, value: str) -> None:
    runtime, _ = _loaded_runtime(tmp_path, ["unused"])
    with pytest.raises(ValueError):
        runtime.translate_sync(value, "en", "zh")


@pytest.mark.parametrize("value", [0, 4097, True, 1.5])
def test_runtime_bounds_max_tokens(tmp_path: Path, value: object) -> None:
    runtime, _ = _loaded_runtime(tmp_path, ["unused"])
    with pytest.raises((TypeError, ValueError)):
        runtime.translate_sync("hello", "en", "zh", max_tokens=value)  # type: ignore[arg-type]


@pytest.mark.parametrize("value", ["", "   ", None])
def test_runtime_rejects_invalid_native_output(tmp_path: Path, value: object) -> None:
    runtime, _ = _loaded_runtime(tmp_path, [value])
    with pytest.raises(RuntimeError, match="empty translation"):
        runtime.translate_sync("hello", "en", "zh")


def test_profiles_select_the_0855_native_backends() -> None:
    assert backend_for_profile("wmt21-en-x") == "m2m100-wmt21"
    assert backend_for_profile("wmt21-x-en") == "m2m100-wmt21"
    assert backend_for_profile("madlad") == "madlad"
    assert backend_for_profile("auto") is None
    with pytest.raises(ValueError):
        backend_for_profile("marian")


async def test_provider_normalizes_codes_and_preserves_public_path() -> None:
    runtime = FakeRuntime(["你好"])
    provider = _provider("madlad", runtime)

    result = await provider.translate("hello", "en-US", "zh-CN")

    assert provider.name == "crisp-mt"
    assert result.text == "你好"
    assert result.path == ("en-US", "zh-CN")
    assert runtime.calls == [("hello", "en", "zh", 384)]


async def test_provider_translates_batch() -> None:
    runtime = FakeRuntime(["一", "二"])
    provider = _provider("madlad", runtime)

    results = await provider.translate_batch(["one", "two"], "en-US", "zh-Hant")

    assert [result.text for result in results] == ["一", "二"]
    assert [result.path for result in results] == [("en-US", "zh-Hant")] * 2
    assert runtime.calls == [(["one", "two"], "en", "zh_Hant", 384)]


@pytest.mark.parametrize(
    ("profile", "source", "target"),
    [
        ("wmt21-en-x", "de", "ja"),
        ("wmt21-en-x", "en", "fr"),
        ("wmt21-x-en", "de", "ja"),
        ("madlad", "en", "tlh"),
    ],
)
async def test_provider_rejects_unsupported_direction(
    profile: str, source: str, target: str
) -> None:
    provider = _provider(profile, FakeRuntime(["unused"]))
    with pytest.raises(UnsupportedLanguagePair):
        await provider.translate("text", source, target)


def test_validate_session_languages_handles_auto_and_directional_models() -> None:
    assert validate_session_languages("wmt21-en-x", "auto", ["de", "fr"]) == ["auto", "fr"]
    assert validate_session_languages("wmt21-x-en", "de", ["en"]) == []
    assert validate_session_languages("wmt21-x-en", "de", ["ja"]) == ["ja"]
