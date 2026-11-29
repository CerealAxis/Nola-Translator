"""Pinned sherpa-onnx Qwen3-ASR snapshots."""
from __future__ import annotations

from .manager import FileEntry, ModelSpec


QWEN3_ASR_0_6B_ONNX_INT8 = ModelSpec(
    model_id="qwen3-asr-0.6b-onnx-int8",
    directory="qwen3-asr-0.6b-onnx-int8",
    repo="csukuangfj2/sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25",
    revision="68818b2313fe77bd06f6a7c5068ff3ef59d02b8a",
    files=(
        FileEntry("conv_frontend.onnx", 44_148_281, "d22dc4423e0940e49884e903d2ea2f7e5567c14fc1aed97e4e26d6b8f208ef9e"),
        FileEntry("decoder.int8.onnx", 755_914_231, "4f6885be5959ae26af3089d38ee7972c5fafbeeb1cf8d5e76eab6d8b61ca5771"),
        FileEntry("encoder.int8.onnx", 182_491_662, "60748d3e6744a57c9c91e1b17424a6c2990567e8adceb0783940c03ed98fa9d9"),
        FileEntry("tokenizer/merges.txt", 1_671_853, blob_sha1="31349551d90c7606f325fe0f11bbb8bd5fa0d7c7"),
        FileEntry("tokenizer/tokenizer_config.json", 12_487, "4942d005604266809309cabc9f4e9cb89ce855d59b14681fdc0e1cc62ea26c4c"),
        FileEntry("tokenizer/vocab.json", 2_776_833, "ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910"),
    ),
)

QWEN3_ASR_1_7B_ONNX_INT8 = ModelSpec(
    model_id="qwen3-asr-1.7b-onnx-int8",
    directory="qwen3-asr-1.7b-onnx-int8",
    repo="paincupid/Qwen3-ASR-1.7B-ONNX-INT8",
    revision="2717e9d4d2a696184c59b63a722b374d4d0fbb0c",
    files=(
        FileEntry("conv_frontend.onnx", 48_080_441, "fa894a4ba53da6a4238f2a6ca0b09362e505d39cecbd646051b033e2e8d7e2fb"),
        FileEntry("decoder.int8.onnx", 2_037_458_645, "c43c853fa6e97d08365cb8a5502b360b595cd43c00dc60e4d8ca7cc18cad460b"),
        FileEntry("encoder.int8.onnx", 314_222_162, "436fbd910a0c8914851e5ac1354e807be9f283d08a5da728adaa609731c41469"),
        FileEntry("tokenizer/merges.txt", 1_671_853, "8831e4f1a044471340f7c0a83d7bd71306a5b867e95fd870f74d0c5308a904d5"),
        FileEntry("tokenizer/tokenizer_config.json", 12_487, "4942d005604266809309cabc9f4e9cb89ce855d59b14681fdc0e1cc62ea26c4c"),
        FileEntry("tokenizer/vocab.json", 2_776_833, "ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910"),
    ),
)

SHERPA_ONNX_ASR_SPECS = (QWEN3_ASR_0_6B_ONNX_INT8, QWEN3_ASR_1_7B_ONNX_INT8)
SHERPA_ONNX_ASR_NAMES = {
    QWEN3_ASR_0_6B_ONNX_INT8.model_id: "Qwen3-ASR 0.6B INT8 · ONNX",
    QWEN3_ASR_1_7B_ONNX_INT8.model_id: "Qwen3-ASR 1.7B INT8 · ONNX",
}
