import re

import pytest

from nola_translator_engine.models.catalog import HYMT2_1_8B_Q4_K_M, HYMT2_7B_Q4_K_M
from nola_translator_engine.models.hymt2_official_catalog import (
    HYMT2_ADDITIONAL_GGUF_SPECS,
    HYMT2_TRANSFORMERS_SPECS,
)
from nola_translator_engine.models.hymt3_catalog import (
    HYMT3_GGUF_SPECS,
    HYMT3_LANGUAGE_NAMES,
    HYMT3_SPECS,
    HYMT3_TRANSFORMERS_SPECS,
)
from nola_translator_engine.resources import ResourceManager


def test_hymt2_official_matrix_includes_every_supported_standard_variant():
    specs = (HYMT2_1_8B_Q4_K_M, HYMT2_7B_Q4_K_M,
             *HYMT2_ADDITIONAL_GGUF_SPECS, *HYMT2_TRANSFORMERS_SPECS)
    assert {spec.model_id for spec in specs} == {
        "hy-mt2-1.8b-bf16", "hy-mt2-1.8b-fp8", "hy-mt2-1.8b-q4-k-m",
        "hy-mt2-1.8b-q6-k", "hy-mt2-1.8b-q8-0",
        "hy-mt2-7b-bf16", "hy-mt2-7b-fp8", "hy-mt2-7b-q4-k-m",
        "hy-mt2-7b-q6-k", "hy-mt2-7b-q8-0",
        "hy-mt2-30b-a3b-bf16", "hy-mt2-30b-a3b-fp8",
        "hy-mt2-30b-a3b-q4-k-m", "hy-mt2-30b-a3b-q8-0",
    }


def test_hymt3_matrix_and_language_catalog_are_complete():
    assert len(HYMT3_TRANSFORMERS_SPECS) == 6
    assert len(HYMT3_GGUF_SPECS) == 8
    assert len(HYMT3_SPECS) == 14
    assert len(HYMT3_LANGUAGE_NAMES) == len(set(HYMT3_LANGUAGE_NAMES)) == 102
    assert {"zh-Hant", "yue", "ckb", "kk-cyrl", "mn-cyrl", "no"} <= set(HYMT3_LANGUAGE_NAMES)


@pytest.mark.parametrize("spec", (*HYMT2_TRANSFORMERS_SPECS, *HYMT2_ADDITIONAL_GGUF_SPECS, *HYMT3_SPECS),
                         ids=lambda spec: spec.model_id)
def test_hymt_manifests_are_pinned_and_hash_every_file(spec):
    assert re.fullmatch(r"[0-9a-f]{40}", spec.revision)
    if spec.modelscope_repo:
        assert re.fullmatch(r"[0-9a-f]{40}", spec.modelscope_revision)
    assert spec.files
    assert all(entry.size > 0 and (entry.sha256 or entry.blob_sha1) for entry in spec.files)
    assert spec.url_for(spec.files[0], source="hf-mirror").startswith("https://hf-mirror.com/")


@pytest.mark.parametrize("spec,engine,provider", [
    *((spec, "llama", "hymt2") for spec in HYMT2_ADDITIONAL_GGUF_SPECS),
    *((spec, "pytorch", "transformers-causal") for spec in HYMT2_TRANSFORMERS_SPECS),
    *((spec, "llama", "hymt3") for spec in HYMT3_GGUF_SPECS),
    *((spec, "pytorch", "transformers-causal") for spec in HYMT3_TRANSFORMERS_SPECS),
], ids=lambda item: getattr(item, "model_id", str(item)))
def test_hymt_resources_select_the_weight_loader(tmp_path, spec, engine, provider):
    manager = ResourceManager(tmp_path / "models", lambda _event: None)
    record = manager.record(spec.model_id)
    assert record.provider == provider
    assert record.downloadBytes == spec.total_bytes
    assert manager.configuration(spec.model_id).engine == engine
    assert manager.adapter_for(spec.model_id) == ("llama.cpp" if engine == "llama" else "transformers-causal")
    if spec in HYMT3_SPECS:
        assert len(record.languages) == 102
    if engine == "llama":
        assert manager.translation_gguf_path(spec.model_id).suffix == ".gguf"
