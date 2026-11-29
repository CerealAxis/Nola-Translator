"""Pinned official sherpa-onnx Fun-ASR Nano snapshots."""
from __future__ import annotations

from .manager import FileEntry, ModelSpec


_TOKENIZER_FILES = (
    FileEntry(
        "Qwen3-0.6B/merges.txt",
        1_671_853,
        blob_sha1="31349551d90c7606f325fe0f11bbb8bd5fa0d7c7",
    ),
    FileEntry(
        "Qwen3-0.6B/tokenizer.json",
        11_422_654,
        "aeb13307a71acd8fe81861d94ad54ab689df773318809eed3cbe794b4492dae4",
    ),
    FileEntry(
        "Qwen3-0.6B/vocab.json",
        2_776_833,
        "ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910",
    ),
)


FUN_ASR_NANO_2512_ONNX_INT8 = ModelSpec(
    model_id="fun-asr-nano-2512-onnx-int8",
    directory="fun-asr-nano-2512-onnx-int8",
    repo="csukuangfj/sherpa-onnx-funasr-nano-int8-2025-12-30",
    revision="6f16bd378457e13f36ccf3910df9017f96c346fb",
    files=(
        FileEntry(
            "embedding.int8.onnx",
            155_584_380,
            "95e61cd0c9c3b9543339a4cf973c95c116815e745ccc1e0285cbd81f76d18644",
        ),
        FileEntry(
            "encoder_adaptor.int8.onnx",
            237_792_748,
            "f36dea2e30fbc33b5db1d7a7265cc976c5e5586c77b042d5adb1ad27c72db422",
        ),
        FileEntry(
            "llm.int8.onnx",
            600_356_593,
            "dfbf9aa3be41bccc257587f151e15c63fbe1b549f2b517f5ccd5bdce3bf4322a",
        ),
        *_TOKENIZER_FILES,
    ),
)

FUN_ASR_NANO_2512_ONNX_FP16 = ModelSpec(
    model_id="fun-asr-nano-2512-onnx-fp16",
    directory="fun-asr-nano-2512-onnx-fp16",
    repo="csukuangfj/sherpa-onnx-funasr-nano-fp16-2025-12-30",
    revision="6674f96e8553f5e33c09997b551dc563d817bc02",
    files=(
        FileEntry(
            "embedding.int8.onnx",
            155_584_380,
            "95e61cd0c9c3b9543339a4cf973c95c116815e745ccc1e0285cbd81f76d18644",
        ),
        FileEntry(
            "encoder_adaptor.int8.onnx",
            237_792_748,
            "f36dea2e30fbc33b5db1d7a7265cc976c5e5586c77b042d5adb1ad27c72db422",
        ),
        FileEntry(
            "llm.fp16.onnx",
            1_192_981_814,
            "2bb5d74cc735a5f1b23163203b5b9528bfac4285ebb89e2f38db7d1fdb30bb2c",
        ),
        *_TOKENIZER_FILES,
    ),
)

FUN_ASR_NANO_2512_ONNX_FP32 = ModelSpec(
    model_id="fun-asr-nano-2512-onnx-fp32",
    directory="fun-asr-nano-2512-onnx-fp32",
    repo="csukuangfj/sherpa-onnx-funasr-nano-2025-12-30",
    revision="fcf912d5da5c7bb639404ae1d05232e923129fb0",
    files=(
        FileEntry(
            "embedding.onnx",
            622_331_615,
            "bd47bf16bf73627b0d77719ab39fb4342e430ac706bc17e1731905ef2ca06f53",
        ),
        FileEntry(
            "encoder_adaptor.onnx",
            930_411_625,
            "8a8e7dd0613db206d19390c19423aa1eb2a41f35805183d7acfb46f916a6b824",
        ),
        FileEntry(
            "llm.fp32.onnx",
            1_034_258,
            "8c700466a7e83ba1ddf58f94b373f2d96e01f3b7646ad45b97db14d1ce2405d9",
        ),
        FileEntry(
            "llm.fp32.data",
            2_384_171_008,
            "27766d723f396958ee5d7434dcd94d89649e376db30f253fcbf2c0d13a41538e",
        ),
        *_TOKENIZER_FILES,
    ),
)

FUN_ASR_ONNX_SPECS = (
    FUN_ASR_NANO_2512_ONNX_INT8,
    FUN_ASR_NANO_2512_ONNX_FP16,
    FUN_ASR_NANO_2512_ONNX_FP32,
)
FUN_ASR_ONNX_NAMES = {
    FUN_ASR_NANO_2512_ONNX_INT8.model_id: "Fun-ASR Nano 2512 INT8 · ONNX",
    FUN_ASR_NANO_2512_ONNX_FP16.model_id: "Fun-ASR Nano 2512 FP16 · ONNX",
    FUN_ASR_NANO_2512_ONNX_FP32.model_id: "Fun-ASR Nano 2512 FP32 · ONNX",
}
