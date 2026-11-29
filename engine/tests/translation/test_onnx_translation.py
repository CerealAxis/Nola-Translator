from __future__ import annotations

import numpy as np
import pytest

from nola_translator_engine.translation.onnx_translation import (
    OnnxMadladTranslationRuntime,
    _OnnxBundle,
    _package_directory,
)


def test_package_directory_finds_a_single_nested_runtime_package(tmp_path) -> None:
    package = tmp_path / "variant" / "cpu"
    package.mkdir(parents=True)
    (package / "encoder_model.onnx").touch()
    assert _package_directory(tmp_path, "encoder_model.onnx") == package


def test_package_directory_rejects_missing_or_ambiguous_packages(tmp_path) -> None:
    with pytest.raises(ValueError, match="found 0"):
        _package_directory(tmp_path, "encoder_model.onnx")
    for name in ("first", "second"):
        folder = tmp_path / name
        folder.mkdir()
        (folder / "encoder_model.onnx").touch()
    with pytest.raises(ValueError, match="found 2"):
        _package_directory(tmp_path, "encoder_model.onnx")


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

