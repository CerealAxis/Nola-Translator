"""Pinned Qwen3.5 GGUF checkpoints for local llama.cpp inference."""
from __future__ import annotations

from .manager import FileEntry, ModelSpec
from .modelscope_mirrors import with_modelscope_mirror


def _qwen35(
    size: str,
    quantization: str,
    revision: str,
    files: tuple[tuple[str, int, str], ...],
    *,
    modelscope_revision: str = "",
) -> ModelSpec:
    model_id = f"qwen35-{size.lower()}-{quantization.lower().replace('_', '-')}"
    entries = tuple(FileEntry(*entry) for entry in files)
    repo = f"unsloth/Qwen3.5-{size}-GGUF"
    return with_modelscope_mirror(ModelSpec(
        model_id,
        model_id,
        repo,
        revision,
        entries,
        modelscope_repo=repo if modelscope_revision else None,
        modelscope_revision=modelscope_revision,
        modelscope_files=entries if modelscope_revision else (),
    ))


QWEN35_SPECS = (
    _qwen35(
        "0.8B", "Q4_K_M", "6ab461498e2023f6e3c1baea90a8f0fe38ab64d0",
        (("Qwen3.5-0.8B-Q4_K_M.gguf", 532_517_120,
          "bd258782e35f7f458f8aced1adc053e6e92e89bc735ba3be89d38a06121dc517"),),
        modelscope_revision="88467eb7c8e3b6e7894c794f373050d4dbc6ae8a",
    ),
    _qwen35(
        "0.8B", "Q8_0", "6ab461498e2023f6e3c1baea90a8f0fe38ab64d0",
        (("Qwen3.5-0.8B-Q8_0.gguf", 811_843_840,
          "0ad885ffd4bb022fc4f0d33a3308fa108ef8613159d3b3a67e23abca056b7a6c"),),
    ),
    _qwen35(
        "2B", "Q4_K_M", "f6d5376be1edb4d416d56da11e5397a961aca8ae",
        (("Qwen3.5-2B-Q4_K_M.gguf", 1_280_835_840,
          "aaf42c8b7c3cab2bf3d69c355048d4a0ee9973d48f16c731c0520ee914699223"),),
        modelscope_revision="90057e31161eb95cc0bc1413c4f53b44de9b49c8",
    ),
    _qwen35(
        "2B", "Q8_0", "f6d5376be1edb4d416d56da11e5397a961aca8ae",
        (("Qwen3.5-2B-Q8_0.gguf", 2_012_012_800,
          "1b04acba824817554f4ce23639bc8495ff70453b8fcb047900c731521021f2c1"),),
    ),
    _qwen35(
        "4B", "Q4_K_M", "e87f176479d0855a907a41277aca2f8ee7a09523",
        (("Qwen3.5-4B-Q4_K_M.gguf", 2_740_937_888,
          "00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4"),),
        modelscope_revision="167b4afc359863325cb4164418c715421b4e9118",
    ),
    _qwen35(
        "4B", "Q8_0", "e87f176479d0855a907a41277aca2f8ee7a09523",
        (("Qwen3.5-4B-Q8_0.gguf", 4_482_403_488,
          "10cc391b403021dd11c614679d2fd92f611c3681d29e29651b717316965d61e1"),),
    ),
    _qwen35(
        "9B", "Q4_K_M", "3885219b6810b007914f3a7950a8d1b469d598a5",
        (("Qwen3.5-9B-Q4_K_M.gguf", 5_680_522_464,
          "03b74727a860a56338e042c4420bb3f04b2fec5734175f4cb9fa853daf52b7e8"),),
    ),
    _qwen35(
        "9B", "Q8_0", "3885219b6810b007914f3a7950a8d1b469d598a5",
        (("Qwen3.5-9B-Q8_0.gguf", 9_527_502_048,
          "809626574d0cb43d4becfa56169980da2bb448f2299270f7be443cb89d0a6ae4"),),
    ),
    _qwen35(
        "27B", "Q4_K_M", "3221f178a6b842d04f1fb42f1c413534adcc0a6a",
        (("Qwen3.5-27B-Q4_K_M.gguf", 16_740_812_704,
          "84b5f7f112156d63836a01a69dc3f11a6ba63b10a23b8ca7a7efaf52d5a2d806"),),
    ),
    _qwen35(
        "27B", "Q5_K_M", "3221f178a6b842d04f1fb42f1c413534adcc0a6a",
        (("Qwen3.5-27B-Q5_K_M.gguf", 19_608_995_744,
          "e41a488a3f013dbfb323563d7250105b1e708daf084942f9011344ad1525996f"),),
    ),
)

_QUANTIZATION_NAMES = {
    "q4-k-m": "Q4_K_M",
    "q5-k-m": "Q5_K_M",
    "q8-0": "Q8_0",
}


def _name(spec: ModelSpec) -> str:
    suffix = next(key for key in _QUANTIZATION_NAMES if spec.model_id.endswith(f"-{key}"))
    size = spec.model_id.removeprefix("qwen35-").removesuffix(f"-{suffix}").upper()
    return f"Qwen3.5 {size} {_QUANTIZATION_NAMES[suffix]} · llama.cpp"


QWEN35_NAMES = {spec.model_id: _name(spec) for spec in QWEN35_SPECS}
