import re

from nola_translator_engine.models.hymt3_onnx_catalog import (
    HYMT3_1_8B_ONNX_Q4F16,
    HYMT3_ONNX_NAMES,
    HYMT3_ONNX_SPECS,
)


def test_hymt3_onnx_snapshot_is_pinned_and_complete():
    spec = HYMT3_1_8B_ONNX_Q4F16

    assert HYMT3_ONNX_SPECS == (spec,)
    assert HYMT3_ONNX_NAMES[spec.model_id] == "Hy-MT3 1.8B ONNX Q4F16"
    assert re.fullmatch(r"[0-9a-f]{40}", spec.revision)
    assert spec.total_bytes == 1_084_899_768
    assert {entry.path for entry in spec.files} >= {
        "chat_template.jinja",
        "config.json",
        "generation_config.json",
        "onnx/model_q4f16.onnx",
        "onnx/model_q4f16.onnx_data",
        "tokenizer.json",
        "tokenizer_config.json",
    }
    assert all(entry.size > 0 and (entry.sha256 or entry.blob_sha1) for entry in spec.files)


def test_hymt3_onnx_snapshot_uses_the_selected_hugging_face_endpoint():
    spec = HYMT3_1_8B_ONNX_Q4F16

    assert spec.url_for(spec.files[0], source="hf-mirror").startswith("https://hf-mirror.com/")
    assert spec.url_for(spec.files[0], source="huggingface").startswith("https://huggingface.co/")
