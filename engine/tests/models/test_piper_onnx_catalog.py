from nola_translator_engine.models.piper_onnx_catalog import (
    PIPER_ONNX_LANGUAGES,
    PIPER_ONNX_NAMES,
    PIPER_ONNX_REVISION,
    PIPER_ONNX_SPECS,
)


def test_piper_onnx_catalog_matches_existing_voice_choices() -> None:
    assert len(PIPER_ONNX_SPECS) == 10
    assert len({spec.model_id for spec in PIPER_ONNX_SPECS}) == 10
    assert set(PIPER_ONNX_NAMES) == {spec.model_id for spec in PIPER_ONNX_SPECS}
    assert set(PIPER_ONNX_LANGUAGES) == set(PIPER_ONNX_NAMES)
    assert {language for values in PIPER_ONNX_LANGUAGES.values() for language in values} == {"de", "en"}


def test_piper_onnx_files_are_pinned_and_verifiable() -> None:
    assert PIPER_ONNX_REVISION == "613b6e5ad36ddca4e70e171957291483dc244d9f"
    for spec in PIPER_ONNX_SPECS:
        assert spec.revision == PIPER_ONNX_REVISION
        model, config = spec.files
        assert model.path.endswith(".onnx")
        assert model.sha256 is not None and len(model.sha256) == 64
        assert config.path == model.path + ".json"
        assert config.blob_sha1 is not None and len(config.blob_sha1) == 40
        assert model.size > config.size > 0
