import re

from nola_translator_engine.models.catalog import (
    HYMT2_1_8B_IQ2_M,
    HYMT2_1_8B_Q3_K_M,
    HYMT2_1_8B_Q4_K_M,
    HYMT2_7B_Q4_K_M,
    INDEX_TRANSLATE_2B_Q4_K_M,
    INDEX_TRANSLATE_9B_Q4_K_M,
    INDEX_TRANSLATE_35B_A3B_Q4_K_M,
)
from nola_translator_engine.models.hymt2_official_catalog import (
    HYMT2_ADDITIONAL_GGUF_SPECS,
    HYMT2_TRANSFORMERS_SPECS,
)
from nola_translator_engine.models.hymt3_catalog import HYMT3_GGUF_SPECS
from nola_translator_engine.models.mt_expansion_catalog import (
    HYMT2_COMMUNITY_GGUF_SPECS,
    HYMT3_COMMUNITY_GGUF_SPECS,
    INDEX_TRANSLATE_ADDITIONAL_GGUF_SPECS,
    MT_EXPANSION_NAMES,
    MT_EXPANSION_SPECS,
)


def test_mt_expansion_manifests_are_immutable_and_verifiable():
    for spec in MT_EXPANSION_SPECS:
        assert re.fullmatch(r"[0-9a-f]{40}", spec.revision), spec.model_id
        assert spec.files, spec.model_id
        assert all(entry.size > 0 for entry in spec.files), spec.model_id
        assert all(
            re.fullmatch(r"[0-9a-f]{64}", entry.sha256 or "")
            or re.fullmatch(r"[0-9a-f]{40}", entry.blob_sha1 or "")
            for entry in spec.files
        ), spec.model_id
        assert spec.url_for(spec.files[0], source="hf-mirror").startswith(
            "https://hf-mirror.com/"
        ), spec.model_id
        if spec.modelscope_repo:
            assert re.fullmatch(r"[0-9a-f]{40}", spec.modelscope_revision), spec.model_id
            assert all(
                re.fullmatch(r"[0-9a-f]{64}", entry.sha256 or "")
                for entry in spec.files_for("modelscope")
            ), spec.model_id


def test_index_translate_matrix_has_every_single_file_quant_and_one_projector():
    specs = (
        INDEX_TRANSLATE_2B_Q4_K_M,
        INDEX_TRANSLATE_9B_Q4_K_M,
        INDEX_TRANSLATE_35B_A3B_Q4_K_M,
        *INDEX_TRANSLATE_ADDITIONAL_GGUF_SPECS,
    )
    expected = {
        "2b": {
            "iq4-xs", "q2-k", "q3-k-l", "q3-k-m", "q3-k-s", "q4-k-m", "q4-k-s",
            "q5-k-m", "q5-k-s", "q6-k", "q8-0", "f16",
        },
        "9b": {
            "iq4-xs", "q2-k", "q3-k-l", "q3-k-m", "q3-k-s", "q4-k-m", "q4-k-s",
            "q5-k-m", "q5-k-s", "q6-k", "q8-0", "f16",
        },
        "35b-a3b": {
            "iq4-xs", "q2-k", "q3-k-l", "q3-k-m", "q3-k-s", "q4-k-m", "q4-k-s",
            "q5-k-m", "q5-k-s", "q6-k", "q8-0",
        },
    }
    for size, quants in expected.items():
        prefix = f"index-translate-{size}-"
        assert {spec.model_id.removeprefix(prefix) for spec in specs if spec.model_id.startswith(prefix)} == quants

    for spec in INDEX_TRANSLATE_ADDITIONAL_GGUF_SPECS:
        main = [entry for entry in spec.files if "mmproj-" not in entry.path]
        projector = [entry for entry in spec.files if "mmproj-Q8_0" in entry.path]
        assert len(main) == len(projector) == 1
        assert main[0].path.endswith(".gguf")
        assert {entry.path for entry in spec.files_for("modelscope")} == {
            entry.path for entry in spec.files
        }
    assert not any(
        spec.model_id == "index-translate-35b-a3b-f16"
        for spec in INDEX_TRANSLATE_ADDITIONAL_GGUF_SPECS
    )


def test_hymt_community_catalogs_add_only_new_single_file_quantizations():
    existing_hymt2 = {
        spec.model_id for spec in (
            HYMT2_1_8B_Q4_K_M,
            HYMT2_1_8B_Q3_K_M,
            HYMT2_1_8B_IQ2_M,
            HYMT2_7B_Q4_K_M,
            *HYMT2_ADDITIONAL_GGUF_SPECS,
            *HYMT2_TRANSFORMERS_SPECS,
        )
    }
    existing_hymt3 = {spec.model_id for spec in HYMT3_GGUF_SPECS}
    hymt2_ids = {spec.model_id for spec in HYMT2_COMMUNITY_GGUF_SPECS}
    hymt3_ids = {spec.model_id for spec in HYMT3_COMMUNITY_GGUF_SPECS}

    assert len(HYMT2_COMMUNITY_GGUF_SPECS) == len(hymt2_ids) == 28
    assert len(HYMT3_COMMUNITY_GGUF_SPECS) == len(hymt3_ids) == 29
    assert existing_hymt2.isdisjoint(hymt2_ids)
    assert existing_hymt3.isdisjoint(hymt3_ids)
    assert all(len(spec.files) == 1 and spec.files[0].path.endswith(".gguf")
               for spec in (*HYMT2_COMMUNITY_GGUF_SPECS, *HYMT3_COMMUNITY_GGUF_SPECS))
    assert all(not spec.modelscope_repo
               for spec in (*HYMT2_COMMUNITY_GGUF_SPECS, *HYMT3_COMMUNITY_GGUF_SPECS))


def test_mt_expansion_names_cover_every_new_resource_once():
    ids = [spec.model_id for spec in MT_EXPANSION_SPECS]
    assert len(ids) == len(set(ids)) == 89
    assert MT_EXPANSION_NAMES.keys() == set(ids)
    assert all(name.strip() for name in MT_EXPANSION_NAMES.values())
