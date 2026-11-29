from nola_translator_engine.models.asr_expansion_catalog import (
    FUN_ASR_MLT_NANO_2512,
    FUN_ASR_NANO_2512,
    FUN_ASR_PYTORCH_LANGUAGES,
    FUN_ASR_PYTORCH_SPECS,
)
from nola_translator_engine.models.qwen_gguf_catalog import (
    QWEN3_ASR_0_6B_ADDITIONAL_GGUF_SPECS,
    QWEN3_ASR_1_7B_ADDITIONAL_GGUF_SPECS,
    QWEN3_ASR_GGUF_NAMES,
    QWEN3_ASR_GGUF_SPECS,
)


def test_qwen3_asr_gguf_matrix_has_pinned_single_file_variants() -> None:
    assert len(QWEN3_ASR_0_6B_ADDITIONAL_GGUF_SPECS) == 9
    assert len(QWEN3_ASR_1_7B_ADDITIONAL_GGUF_SPECS) == 9
    assert len(QWEN3_ASR_GGUF_SPECS) == 24
    assert len({spec.model_id for spec in QWEN3_ASR_GGUF_SPECS}) == 24
    assert set(QWEN3_ASR_GGUF_NAMES) == {spec.model_id for spec in QWEN3_ASR_GGUF_SPECS}

    expected_suffixes = {
        "iq4-xs", "q2-k", "q3-k-l", "q3-k-m", "q3-k-s",
        "q4-k-s", "q5-k-m", "q5-k-s", "q6-k",
    }
    for size, revision, specs in (
        ("0.6b", "39c0af5b4099296b922e9b61db2fce4317fe2d35", QWEN3_ASR_0_6B_ADDITIONAL_GGUF_SPECS),
        ("1.7b", "664b960e358348943aefcdc26b3cf09eff1fb0ac", QWEN3_ASR_1_7B_ADDITIONAL_GGUF_SPECS),
    ):
        assert {spec.model_id.removeprefix(f"qwen3-asr-{size}-gguf-") for spec in specs} == expected_suffixes
        assert {spec.revision for spec in specs} == {revision}
        assert all(len(spec.files) == 2 for spec in specs)
        assert all(spec.files[0].path.endswith(".gguf") for spec in specs)
        assert all("mmproj" in spec.files[1].path for spec in specs)
        assert all(file.sha256 and len(file.sha256) == 64 for spec in specs for file in spec.files)


def test_fun_asr_official_snapshots_are_complete_and_pinned() -> None:
    assert FUN_ASR_NANO_2512.revision == "272c57b82523ada6fd87095e955f8e29100979ab"
    assert FUN_ASR_MLT_NANO_2512.revision == "2c088f535108689beff7e11cdc3d792af7d56552"
    assert FUN_ASR_NANO_2512.files[0].sha256 == (
        "55ae0d2fee369f0f11cce0795f6927934ad17cf11b278a7e56a51272074160bb"
    )
    assert FUN_ASR_MLT_NANO_2512.files[0].sha256 == (
        "36e34a56990559c948af0624b59b1d27fcc091c2df43412ab7fd648f3951d6ba"
    )
    required = {
        "model.pt", "config.yaml", "configuration.json", "multilingual.tiktoken",
        "Qwen3-0.6B/config.json", "Qwen3-0.6B/generation_config.json",
        "Qwen3-0.6B/merges.txt", "Qwen3-0.6B/tokenizer.json",
        "Qwen3-0.6B/tokenizer_config.json", "Qwen3-0.6B/vocab.json",
    }
    assert len(FUN_ASR_PYTORCH_SPECS) == 2
    assert all({entry.path for entry in spec.files} == required for spec in FUN_ASR_PYTORCH_SPECS)
    assert all(entry.sha256 or entry.blob_sha1 for spec in FUN_ASR_PYTORCH_SPECS for entry in spec.files)
    assert len(FUN_ASR_PYTORCH_LANGUAGES[FUN_ASR_NANO_2512.model_id]) == 4
    assert len(FUN_ASR_PYTORCH_LANGUAGES[FUN_ASR_MLT_NANO_2512.model_id]) == 31
