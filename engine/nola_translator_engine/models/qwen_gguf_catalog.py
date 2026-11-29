"""Pinned Qwen3-ASR llama.cpp GGUF weights and their matching audio projectors."""
from __future__ import annotations

from .manager import FileEntry, ModelSpec

QWEN3_ASR_0_6B_GGUF_Q4_K_M = ModelSpec(
    "qwen3-asr-0.6b-gguf-q4-k-m", "qwen3-asr-0.6b-gguf-q4-k-m", "mradermacher/Qwen3-ASR-0.6B-GGUF", "6cf166e9f1c5bd2521108e3410ee5358de5eabab",
    (
        FileEntry("Qwen3-ASR-0.6B.Q4_K_M.gguf", 484216288, "40d27969c614b4492f330baa41fcc8d00e25264aebbe3f16eaf5e4bd5af35cd5"),
        FileEntry("Qwen3-ASR-0.6B.mmproj-Q8_0.gguf", 214392608, "0138afe958883431cffc177cbb24b2ec2f2f56c2766d2cf7f02157d707b684ad"),
    ),
)

QWEN3_ASR_1_7B_GGUF_Q4_K_M = ModelSpec(
    "qwen3-asr-1.7b-gguf-q4-k-m", "qwen3-asr-1.7b-gguf-q4-k-m", "slyusarev/Qwen3-ASR-1.7B-GGUF", "3f45ea4f5f84f3159a561c9ece8063d56e740648",
    (
        FileEntry("Qwen3-ASR-1.7B-Q4_K_M.gguf", 1282435008, "f53b45df729c90a182612b759227daa9bb72139b012a87e558dd6c204d486ae9"),
        FileEntry("mmproj-Qwen3-ASR-1.7B-Q8_0.gguf", 355709344, "46c1d533af3f354ceb37ce855dbceff7da7fa7cf1e6a523df3b13440bd164c0d"),
    ),
)

QWEN3_ASR_0_6B_GGUF_Q8_0 = ModelSpec(
    "qwen3-asr-0.6b-gguf-q8-0", "qwen3-asr-0.6b-gguf-q8-0", "ggml-org/Qwen3-ASR-0.6B-GGUF", "928ab958557df9aa2ef1c93e0e83c7ad0933fae2",
    (
        FileEntry("Qwen3-ASR-0.6B-Q8_0.gguf", 804749248, "bca259818b50ca7c4c05e9bdb35a5dc04fa039653a6d6f3f0f331f96f6aa1971"),
        FileEntry("mmproj-Qwen3-ASR-0.6B-Q8_0.gguf", 214392480, "41a342b5e4c514e968cb756de6cd1b7be39eff43c44c57a2ef5fc6522e36603d"),
    ),
    modelscope_repo="ggml-org/Qwen3-ASR-0.6B-GGUF",
    modelscope_revision="86222636b790fae434fb24c03c46fc817dfb27b2",
    modelscope_files=(
        FileEntry("Qwen3-ASR-0.6B-Q8_0.gguf", 804749248, "bca259818b50ca7c4c05e9bdb35a5dc04fa039653a6d6f3f0f331f96f6aa1971"),
        FileEntry("mmproj-Qwen3-ASR-0.6B-Q8_0.gguf", 214392480, "41a342b5e4c514e968cb756de6cd1b7be39eff43c44c57a2ef5fc6522e36603d"),
    ),
)

QWEN3_ASR_0_6B_GGUF_BF16 = ModelSpec(
    "qwen3-asr-0.6b-gguf-bf16", "qwen3-asr-0.6b-gguf-bf16", "ggml-org/Qwen3-ASR-0.6B-GGUF", "928ab958557df9aa2ef1c93e0e83c7ad0933fae2",
    (
        FileEntry("Qwen3-ASR-0.6B-bf16.gguf", 1509343168, "12b2894d9a7c98cd8f26670f5a47ab738f42bcc98df21e109be493870c71ba50"),
        FileEntry("mmproj-Qwen3-ASR-0.6B-bf16.gguf", 378575520, "dae36c855f9a82a8916bea2238b24bda69a39d8da8b2f46dee7c103775656039"),
    ),
    modelscope_repo="ggml-org/Qwen3-ASR-0.6B-GGUF",
    modelscope_revision="86222636b790fae434fb24c03c46fc817dfb27b2",
    modelscope_files=(
        FileEntry("Qwen3-ASR-0.6B-bf16.gguf", 1509343168, "12b2894d9a7c98cd8f26670f5a47ab738f42bcc98df21e109be493870c71ba50"),
        FileEntry("mmproj-Qwen3-ASR-0.6B-bf16.gguf", 378575520, "dae36c855f9a82a8916bea2238b24bda69a39d8da8b2f46dee7c103775656039"),
    ),
)

QWEN3_ASR_1_7B_GGUF_Q8_0 = ModelSpec(
    "qwen3-asr-1.7b-gguf-q8-0", "qwen3-asr-1.7b-gguf-q8-0", "ggml-org/Qwen3-ASR-1.7B-GGUF", "36a678687ba7d07a74ca70ccb0e36902e005fb80",
    (
        FileEntry("Qwen3-ASR-1.7B-Q8_0.gguf", 2165034944, "58e22d0532d4eacaf034cfac17a6fed159f37c41390c710186783be439d1fc57"),
        FileEntry("mmproj-Qwen3-ASR-1.7B-Q8_0.gguf", 355709344, "46c1d533af3f354ceb37ce855dbceff7da7fa7cf1e6a523df3b13440bd164c0d"),
    ),
    modelscope_repo="ggml-org/Qwen3-ASR-1.7B-GGUF",
    modelscope_revision="fd6f16ded582f5b0789ef4aea7401707ce49746b",
    modelscope_files=(
        FileEntry("Qwen3-ASR-1.7B-Q8_0.gguf", 2165034944, "58e22d0532d4eacaf034cfac17a6fed159f37c41390c710186783be439d1fc57"),
        FileEntry("mmproj-Qwen3-ASR-1.7B-Q8_0.gguf", 355709344, "46c1d533af3f354ceb37ce855dbceff7da7fa7cf1e6a523df3b13440bd164c0d"),
    ),
)

QWEN3_ASR_1_7B_GGUF_BF16 = ModelSpec(
    "qwen3-asr-1.7b-gguf-bf16", "qwen3-asr-1.7b-gguf-bf16", "ggml-org/Qwen3-ASR-1.7B-GGUF", "36a678687ba7d07a74ca70ccb0e36902e005fb80",
    (
        FileEntry("Qwen3-ASR-1.7B-bf16.gguf", 4069674944, "1af18763dfafde2bbf071ef8a0952f7bee66f140c3565e5ccc5afb07dc1f9227"),
        FileEntry("mmproj-Qwen3-ASR-1.7B-bf16.gguf", 641773984, "8882e9ddab3186f9aa71b1417c847177913e1466655ac944cf86e9b846735d62"),
    ),
    modelscope_repo="ggml-org/Qwen3-ASR-1.7B-GGUF",
    modelscope_revision="fd6f16ded582f5b0789ef4aea7401707ce49746b",
    modelscope_files=(
        FileEntry("Qwen3-ASR-1.7B-bf16.gguf", 4069674944, "1af18763dfafde2bbf071ef8a0952f7bee66f140c3565e5ccc5afb07dc1f9227"),
        FileEntry("mmproj-Qwen3-ASR-1.7B-bf16.gguf", 641773984, "8882e9ddab3186f9aa71b1417c847177913e1466655ac944cf86e9b846735d62"),
    ),
)


def _mradermacher_specs(
    *,
    size_id: str,
    size_label: str,
    revision: str,
    projector_size: int,
    projector_sha256: str,
    weights: tuple[tuple[str, int, str], ...],
) -> tuple[ModelSpec, ...]:
    repo = f"mradermacher/Qwen3-ASR-{size_label}-GGUF"
    projector = f"Qwen3-ASR-{size_label}.mmproj-Q8_0.gguf"
    return tuple(
        ModelSpec(
            f"qwen3-asr-{size_id}-gguf-{quant.lower().replace('_', '-')}",
            f"qwen3-asr-{size_id}-gguf-{quant.lower().replace('_', '-')}",
            repo,
            revision,
            (
                FileEntry(f"Qwen3-ASR-{size_label}.{quant}.gguf", weight_size, weight_sha256),
                FileEntry(projector, projector_size, projector_sha256),
            ),
        )
        for quant, weight_size, weight_sha256 in weights
    )


QWEN3_ASR_0_6B_ADDITIONAL_GGUF_SPECS = _mradermacher_specs(
    size_id="0.6b",
    size_label="0.6B",
    revision="39c0af5b4099296b922e9b61db2fce4317fe2d35",
    projector_size=214_392_608,
    projector_sha256="0138afe958883431cffc177cbb24b2ec2f2f56c2766d2cf7f02157d707b684ad",
    weights=(
        ("IQ4_XS", 451_927_520, "02b3b13c778c6cc565f39d9d274633b191865173aced7e05be620977be7243ea"),
        ("Q2_K", 347_284_960, "780e8be51ab3b2d0f5612cf33bf886ac10fc0f2a9be808abaea709c96fa65aaf"),
        ("Q3_K_L", 435_339_744, "0bd597074fc7b96009919acc54590b4ca8ef90166bf85433e92463de9ca1093c"),
        ("Q3_K_M", 413_975_008, "953ae46c0e62ac5ef05c554c82f1e414931b3c15ff214869f654096c91b45dc3"),
        ("Q3_K_S", 389_923_296, "c1c5cc23b9d9c97a727cb81937dc4f46c02f91432e90e7da5bda1b04b0daf04b"),
        ("Q4_K_S", 470_781_408, "ac987422e9cae947ebef6999d1d0d33f3aea1436473ab8f2ef08f7b745269311"),
        ("Q5_K_M", 551_374_304, "00663d5ffa9d076f866f375f6eca2c3af05a608a037d38f3e24d8ac76026d4fd"),
        ("Q5_K_S", 543_575_520, "332e127ba4e0dd9e21e5ff412e86741b7b43b4d38822feba88251b631dc8a9f0"),
        ("Q6_K", 622_729_696, "10f73c0e707bb2672a1d508e604bbf31def3a06528ac5a123e79cf62a6e4bbdb"),
    ),
)

QWEN3_ASR_1_7B_ADDITIONAL_GGUF_SPECS = _mradermacher_specs(
    size_id="1.7b",
    size_label="1.7B",
    revision="664b960e358348943aefcdc26b3cf09eff1fb0ac",
    projector_size=355_709_472,
    projector_sha256="780b5b48dfbc23c219cc9d3da9fdaccc7da567fa661b3724d19bda50fbcfc8c3",
    weights=(
        ("IQ4_XS", 1_181_583_840, "33bb28421a3bf976eff8f65b5871946e88c0bcad479a46be9539b8fae521f51a"),
        ("Q2_K", 879_892_960, "7179b5510c144a0fd841bb8c0a8aa622df72fe806818ac663b4642afbd70553f"),
        ("Q3_K_L", 1_137_201_632, "6f0ff4b020d7443bb6516d6fa4642652df82709b3581500286494faba121a2b7"),
        ("Q3_K_M", 1_073_238_496, "dfbf333c73c9ac8769733997c1bd63c35236dbe7531e8213c3337f842dec4728"),
        ("Q3_K_S", 1_000_952_288, "18e94ae46c2fdbf602e33d0263e15b6a2cba6aa3b83cab3f0d95c45b01012d15"),
        ("Q4_K_S", 1_235_216_864, "7cde242213aad6abf2ac1c671ad03a00bd197c01a990a8fab2f9d0bd8831cb5f"),
        ("Q5_K_M", 1_471_801_824, "61ee49cb2dbf37d49ad9413661f8ee3e715ce14ba775b3f8dc528fa682cbe606"),
        ("Q5_K_S", 1_444_506_080, "a0d06001de72309518270ecc377a977b14818b14d815fa015a7e3333fff43a30"),
        ("Q6_K", 1_673_003_488, "534b653ee0074264c80533df9637e9eb556c04457f30cd1ba08fe48dcb608263"),
    ),
)

QWEN3_ASR_GGUF_SPECS = (
    QWEN3_ASR_0_6B_GGUF_Q4_K_M,
    QWEN3_ASR_1_7B_GGUF_Q4_K_M,
    QWEN3_ASR_0_6B_GGUF_Q8_0,
    QWEN3_ASR_0_6B_GGUF_BF16,
    QWEN3_ASR_1_7B_GGUF_Q8_0,
    QWEN3_ASR_1_7B_GGUF_BF16,
    *QWEN3_ASR_0_6B_ADDITIONAL_GGUF_SPECS,
    *QWEN3_ASR_1_7B_ADDITIONAL_GGUF_SPECS,
)

QWEN3_ASR_GGUF_NAMES = {
    spec.model_id: (
        f"Qwen3-ASR {'0.6B' if '-0.6b-' in spec.model_id else '1.7B'} "
        f"{spec.model_id.rsplit('-gguf-', 1)[1].upper().replace('-', '_')}"
    )
    for spec in QWEN3_ASR_GGUF_SPECS
}
