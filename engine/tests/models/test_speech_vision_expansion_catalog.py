from nola_translator_engine.models.speech_vision_expansion_catalog import (
    MANGA_OCR_PYTORCH,
    PIPER_MULTILINGUAL_ONNX_LANGUAGES,
    PIPER_MULTILINGUAL_ONNX_NAMES,
    PIPER_MULTILINGUAL_ONNX_SPECS,
    SENSEVOICE_SHERPA_ONNX_INT8,
    SPEECH_VISION_EXPANSION_SPECS,
    VIBEVOICE_ASR_GGUF_SPECS,
    VIBEVOICE_ASR_PYTORCH,
)


def test_expansion_catalog_is_pinned_and_integrity_checkable():
    assert len({spec.model_id for spec in SPEECH_VISION_EXPANSION_SPECS}) == len(
        SPEECH_VISION_EXPANSION_SPECS
    )
    for spec in SPEECH_VISION_EXPANSION_SPECS:
        assert len(spec.revision) == 40
        assert spec.files
        for entry in spec.files:
            assert entry.size > 0
            assert bool(entry.sha256) != bool(entry.blob_sha1)


def test_sensevoice_and_vibevoice_snapshots_have_native_loader_layouts():
    assert [entry.path for entry in SENSEVOICE_SHERPA_ONNX_INT8.files] == [
        "model.int8.onnx",
        "tokens.txt",
    ]
    assert len(VIBEVOICE_ASR_GGUF_SPECS) == 3
    for spec in VIBEVOICE_ASR_GGUF_SPECS:
        assert spec.files[0].path.endswith(".gguf")
        assert spec.files[1].path.startswith("mmproj-")
    assert len([entry for entry in VIBEVOICE_ASR_PYTORCH.files if entry.path.endswith(".safetensors")]) == 8
    assert any(entry.path == "model.safetensors.index.json" for entry in VIBEVOICE_ASR_PYTORCH.files)


def test_manga_snapshot_includes_every_runtime_input():
    assert {entry.path for entry in MANGA_OCR_PYTORCH.files} == {
        "config.json",
        "model.safetensors",
        "preprocessor_config.json",
        "special_tokens_map.json",
        "tokenizer_config.json",
        "vocab.txt",
    }
def test_piper_expansion_adds_eight_verified_language_voices():
    assert len(PIPER_MULTILINGUAL_ONNX_SPECS) == 8
    assert set(PIPER_MULTILINGUAL_ONNX_NAMES) == {
        spec.model_id for spec in PIPER_MULTILINGUAL_ONNX_SPECS
    }
    assert {
        language
        for languages in PIPER_MULTILINGUAL_ONNX_LANGUAGES.values()
        for language in languages
    } == {"zh", "ja", "ko", "es", "fr", "it", "pt", "ru"}
    for spec in PIPER_MULTILINGUAL_ONNX_SPECS:
        model, config = spec.files
        assert model.path.endswith(".onnx")
        assert config.path == model.path + ".json"
