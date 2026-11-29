from __future__ import annotations

from types import SimpleNamespace

import numpy as np
import pytest

from nola_translator_engine.translation.onnx_translation import (
    OnnxGenAiTranslationRuntime,
    OnnxMadladTranslationRuntime,
    _OnnxBundle,
    _package_directory,
)


def test_package_directory_finds_a_single_nested_runtime_package(tmp_path) -> None:
    package = tmp_path / "variant" / "cpu"
    package.mkdir(parents=True)
    (package / "genai_config.json").write_text("{}", encoding="utf-8")
    assert _package_directory(tmp_path, "genai_config.json") == package


def test_package_directory_rejects_missing_or_ambiguous_packages(tmp_path) -> None:
    with pytest.raises(ValueError, match="found 0"):
        _package_directory(tmp_path, "encoder_model.onnx")
    for name in ("first", "second"):
        folder = tmp_path / name
        folder.mkdir()
        (folder / "encoder_model.onnx").touch()
    with pytest.raises(ValueError, match="found 2"):
        _package_directory(tmp_path, "encoder_model.onnx")


def test_onnx_genai_runtime_uses_causal_prompt_and_generation_api(tmp_path) -> None:
    captured: dict[str, object] = {}

    class Tokenizer:
        chat_template = None

        def __call__(self, rendered, **kwargs):
            captured["rendered"] = rendered
            captured["tokenizer_kwargs"] = kwargs
            return {"input_ids": np.asarray([[11, 12]], dtype=np.int64)}

        def decode(self, tokens, **kwargs):
            captured["decode"] = (tokens, kwargs)
            return " translated "

    class GeneratorParams:
        def __init__(self, model):
            captured["params_model"] = model

        def set_search_options(self, **kwargs):
            captured["search"] = kwargs

    class Generator:
        def __init__(self, model, params):
            self.step = 0
            captured["generator"] = (model, params)

        def append_tokens(self, tokens):
            captured["input_ids"] = tokens

        def is_done(self):
            return self.step == 2

        def generate_next_token(self):
            self.step += 1

        def get_next_tokens(self):
            return [40 + self.step]

    api = SimpleNamespace(GeneratorParams=GeneratorParams, Generator=Generator)
    model = object()
    runtime = OnnxGenAiTranslationRuntime(tmp_path, context_size=128)
    runtime._loaded = True
    runtime._bundle = _OnnxBundle(model=model, tokenizer=Tokenizer(), api=api)

    result = runtime.translate_sync("Hello", "en", "zh")

    assert result == "translated"
    assert "Translate the following text into Chinese." in captured["rendered"]
    assert str(captured["rendered"]).endswith("\nHello\n")
    assert captured["tokenizer_kwargs"] == {"return_tensors": "np", "add_special_tokens": False}
    assert captured["input_ids"].dtype == np.int32
    assert captured["search"] == {"max_length": 128, "do_sample": False}
    assert captured["decode"] == ([41, 42], {"skip_special_tokens": True})


def test_onnx_madlad_runtime_uses_seq2seq_prefix_and_decodes_batch(tmp_path) -> None:
    captured: dict[str, object] = {}

    class Tokenizer:
        def __call__(self, prompts, **kwargs):
            captured["prompts"] = prompts
            captured["tokenizer_kwargs"] = kwargs
            return {"input_ids": object()}

        def batch_decode(self, output, **kwargs):
            captured["decode"] = (output, kwargs)
            return [" isa ", "dalawa"]

    class Model:
        def generate(self, **kwargs):
            captured["generate"] = kwargs
            return [1, 2]

    runtime = OnnxMadladTranslationRuntime(tmp_path, context_size=300)
    runtime._loaded = True
    runtime._bundle = _OnnxBundle(model=Model(), tokenizer=Tokenizer())

    result = runtime.translate_batch_sync(["one", "two"], "en", "fil")

    assert result == ["isa", "dalawa"]
    assert captured["prompts"] == ["<2fil> one", "<2fil> two"]
    assert captured["tokenizer_kwargs"] == {"return_tensors": "pt", "padding": True}
    assert captured["generate"]["max_new_tokens"] == 300
    assert captured["generate"]["do_sample"] is False

