from nola_translator_engine.models.kokoro_catalog import (
    KOKORO_NAMES,
    KOKORO_ONNX_REVISION,
    KOKORO_ONNX_SPECS,
    KOKORO_PYTORCH_REVISION,
    KOKORO_PYTORCH_SPEC,
    KOKORO_SPECS,
    KOKORO_VOICES,
)


def test_kokoro_catalog_covers_official_pytorch_and_every_upstream_onnx_quantization():
    assert KOKORO_PYTORCH_REVISION == "f3ff3571791e39611d31c381e3a41a3af07b4987"
    assert KOKORO_ONNX_REVISION == "1939ad2a8e416c0acfeecc08a694d14ef25f2231"
    assert len(KOKORO_ONNX_SPECS) == 8
    assert len(KOKORO_SPECS) == 9
    assert set(KOKORO_NAMES) == {spec.model_id for spec in KOKORO_SPECS}
    assert {spec.model_id for spec in KOKORO_ONNX_SPECS} >= {
        "tts-kokoro-onnx-fp32", "tts-kokoro-onnx-fp16", "tts-kokoro-onnx-q4",
        "tts-kokoro-onnx-q8-0", "tts-kokoro-onnx-uint8",
    }


def test_kokoro_snapshots_pin_all_english_voices_and_verifiable_weights():
    assert len(KOKORO_VOICES) == 28
    assert KOKORO_PYTORCH_SPEC.files[1].path == "kokoro-v1_0.pth"
    assert KOKORO_PYTORCH_SPEC.files[1].sha256 == (
        "496dba118d1a58f5f3db2efc88dbdc216e0483fc89fe6e47ee1f2c53f18ad1e4"
    )
    for spec in KOKORO_SPECS:
        assert all(file.sha256 or file.blob_sha1 for file in spec.files)
        voice_suffix = ".pt" if spec is KOKORO_PYTORCH_SPEC else ".bin"
        voices = [file for file in spec.files if file.path.startswith("voices/")]
        assert len(voices) == 28
        assert all(file.path.endswith(voice_suffix) for file in voices)

