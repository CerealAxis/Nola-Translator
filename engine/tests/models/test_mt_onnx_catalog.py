from __future__ import annotations

import re

import pytest

from nola_translator_engine.models.mt_onnx_catalog import (
    HYMT2_1_8B_ONNX_Q4_K_M,
    MT_ONNX_ADAPTERS,
    MT_ONNX_NAMES,
    MT_ONNX_SPECS,
)


def test_onnx_translation_catalog_maps_each_package_to_its_loader() -> None:
    assert MT_ONNX_SPECS == (HYMT2_1_8B_ONNX_Q4_K_M,)
    assert set(MT_ONNX_NAMES) == {spec.model_id for spec in MT_ONNX_SPECS}
    assert MT_ONNX_ADAPTERS == {
        "hy-mt2-1.8b-onnx-q4-k-m": "onnx-genai",
    }


def test_hymt2_onnx_package_contains_genai_graph_and_tokenizer() -> None:
    paths = {entry.path for entry in HYMT2_1_8B_ONNX_Q4_K_M.files}
    assert paths == {
        "Q4_KQuant_tie/cpu/chat_template.jinja",
        "Q4_KQuant_tie/cpu/genai_config.json",
        "Q4_KQuant_tie/cpu/model.onnx",
        "Q4_KQuant_tie/cpu/model.onnx.data",
        "Q4_KQuant_tie/cpu/tokenizer.json",
        "Q4_KQuant_tie/cpu/tokenizer_config.json",
    }


@pytest.mark.parametrize("spec", MT_ONNX_SPECS, ids=lambda spec: spec.model_id)
def test_onnx_translation_manifests_are_pinned_and_verifiable(spec) -> None:
    assert re.fullmatch(r"[0-9a-f]{40}", spec.revision)
    assert spec.directory == spec.model_id
    assert len({entry.path for entry in spec.files}) == len(spec.files)
    assert all(entry.size > 0 for entry in spec.files)
    assert all(bool(entry.sha256) ^ bool(entry.blob_sha1) for entry in spec.files)
    assert all(not entry.sha256 or re.fullmatch(r"[0-9a-f]{64}", entry.sha256) for entry in spec.files)
    assert all(not entry.blob_sha1 or re.fullmatch(r"[0-9a-f]{40}", entry.blob_sha1) for entry in spec.files)
    assert spec.url_for(spec.files[0], source="hf-mirror").startswith("https://hf-mirror.com/")

