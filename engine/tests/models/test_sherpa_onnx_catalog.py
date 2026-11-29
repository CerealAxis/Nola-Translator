from pathlib import Path

from nola_translator_engine.models.sherpa_onnx_catalog import (
    QWEN3_ASR_0_6B_ONNX_INT8,
    QWEN3_ASR_1_7B_ONNX_INT8,
)


def test_qwen3_asr_onnx_snapshot_is_fully_pinned():
    spec = QWEN3_ASR_0_6B_ONNX_INT8
    assert spec.revision == "68818b2313fe77bd06f6a7c5068ff3ef59d02b8a"
    assert spec.total_bytes == 987_015_347
    assert [entry.path for entry in spec.files] == [
        "conv_frontend.onnx",
        "decoder.int8.onnx",
        "encoder.int8.onnx",
        "tokenizer/merges.txt",
        "tokenizer/tokenizer_config.json",
        "tokenizer/vocab.json",
    ]
    assert all(entry.sha256 or entry.blob_sha1 for entry in spec.files)
    assert all(not Path(entry.path).is_absolute() for entry in spec.files)


def test_qwen3_asr_1_7b_onnx_snapshot_matches_the_pinned_mirror():
    spec = QWEN3_ASR_1_7B_ONNX_INT8
    assert spec.revision == "2717e9d4d2a696184c59b63a722b374d4d0fbb0c"
    assert spec.total_bytes == 2_404_222_421
    assert [entry.path for entry in spec.files] == [
        "conv_frontend.onnx",
        "decoder.int8.onnx",
        "encoder.int8.onnx",
        "tokenizer/merges.txt",
        "tokenizer/tokenizer_config.json",
        "tokenizer/vocab.json",
    ]
    assert all(entry.sha256 and len(entry.sha256) == 64 for entry in spec.files)
