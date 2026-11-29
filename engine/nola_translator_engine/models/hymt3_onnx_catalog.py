"""Pinned WebGPU ONNX snapshot for Hy-MT3 1.8B."""

from __future__ import annotations

from .manager import FileEntry, ModelSpec


HYMT3_1_8B_ONNX_Q4F16 = ModelSpec(
    model_id="hy-mt3-1.8b-onnx-q4f16",
    directory="hy-mt3-1.8b-onnx-q4f16",
    repo="konstbet/Hy-MT3-1.8B-ONNX",
    revision="bbd5b9b1774028a4da4a780fffc3826b069f8227",
    files=(
        FileEntry("LICENSE.txt", 9_673, blob_sha1="7a3099d9e85efe74232548b47874c3fafe71c96c"),
        FileEntry("NOTICE", 633, blob_sha1="cd30dcbe70613fd660cfe6d5945dc9a4a7f85033"),
        FileEntry("chat_template.jinja", 654, blob_sha1="11f06996e3fdef5fc75a350af36dc9862e34cbde"),
        FileEntry("config.json", 1_496, blob_sha1="42d1eaeb02b6273a330991819bbc55391d1bcfe8"),
        FileEntry("generation_config.json", 221, blob_sha1="47115bfcd78eb620a3292f6cbbe5db76df0326ce"),
        FileEntry(
            "onnx/model_q4f16.onnx",
            369_231,
            "21c86744d3f58570df6447b83fa2f9954e376d518832a57654adfca5947ccb5f",
        ),
        FileEntry(
            "onnx/model_q4f16.onnx_data",
            1_074_841_600,
            "0d8ad84eb99cb277de265b90e0a575c5fddb34b81ab6988826b61cd56115b126",
        ),
        FileEntry("special_tokens_map.json", 488, blob_sha1="ede21e29cb7086f12a84eca01cda0a448e368772"),
        FileEntry("tokenizer.json", 9_527_287, blob_sha1="bc8fca20a7f6dbb3c6a6d9e814c6efc999ec80fe"),
        FileEntry("tokenizer_config.json", 148_485, blob_sha1="6179a01f317315b2223886ed0db194b9fc284587"),
    ),
)

HYMT3_ONNX_SPECS = (HYMT3_1_8B_ONNX_Q4F16,)
HYMT3_ONNX_NAMES = {
    HYMT3_1_8B_ONNX_Q4F16.model_id: "Hy-MT3 1.8B ONNX Q4F16",
}
