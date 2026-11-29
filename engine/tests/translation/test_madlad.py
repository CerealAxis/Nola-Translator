from __future__ import annotations

import sys
from contextlib import nullcontext
from types import SimpleNamespace

import pytest

from nola_translator_engine.translation.madlad import (
    MadladTranslationRuntime,
    madlad_language_code,
    madlad_prompt,
)


@pytest.mark.parametrize(
    ("language", "expected"),
    [
        ("pt-BR", "pt"),
        ("fil", "fil"),
        ("tl", "fil"),
        ("zh-Hant", "zh_Hant"),
        ("zh-TW", "zh_Hant"),
    ],
)
def test_madlad_language_code_uses_model_tokens(language: str, expected: str) -> None:
    assert madlad_language_code(language) == expected


def test_madlad_prompt_adds_the_documented_target_prefix() -> None:
    assert madlad_prompt("Bom dia", "en") == "<2en> Bom dia"
    with pytest.raises(ValueError, match="explicit target"):
        madlad_prompt("Hello", "auto")


def test_madlad_runtime_batches_prefixed_prompts(monkeypatch, tmp_path) -> None:
    captured: dict[str, object] = {}

    class Tensor:
        def to(self, device):
            captured.setdefault("devices", []).append(device)
            return self

    class Tokenizer:
        def __call__(self, prompts, **kwargs):
            captured["prompts"] = prompts
            captured["tokenizer_kwargs"] = kwargs
            return {"input_ids": Tensor(), "attention_mask": Tensor()}

        def batch_decode(self, output, **kwargs):
            captured["decode"] = (output, kwargs)
            return [" first ", "second"]

    class Model:
        def generate(self, **kwargs):
            captured["generate"] = kwargs
            return [1, 2]

    monkeypatch.setitem(sys.modules, "torch", SimpleNamespace(inference_mode=nullcontext))
    runtime = MadladTranslationRuntime(tmp_path, device="cpu", context_size=256)
    runtime._loaded = True
    runtime._bundle = SimpleNamespace(model=Model(), tokenizer=Tokenizer())

    result = runtime.translate_batch_sync(["one", "two"], "auto", "zh-TW")

    assert result == ["first", "second"]
    assert captured["prompts"] == ["<2zh_Hant> one", "<2zh_Hant> two"]
    assert captured["tokenizer_kwargs"] == {"return_tensors": "pt", "padding": True}
    assert captured["generate"]["max_new_tokens"] == 256
    assert captured["generate"]["do_sample"] is False

