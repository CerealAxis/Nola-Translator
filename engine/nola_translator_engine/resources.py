"""Explicit management of local recognition and translation models; neither queries nor
caption startup touch the network.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, replace
import errno
import os
from pathlib import Path
import shutil
import threading
import time
from typing import Literal
from uuid import uuid4
from .debug_log import exception_fields, write as write_diagnostic

from .hub import adapter_by_id, classify_hub_error
from .models.catalog import (
    INDEX_TRANSLATE_2B_Q4_K_M,
    INDEX_TRANSLATE_9B_Q4_K_M,
    INDEX_TRANSLATE_35B_A3B_Q4_K_M,
    INDEX_TRANSLATE_2B_BF16,
    INDEX_TRANSLATE_2B_FP8,
    INDEX_TRANSLATE_2B_FP4,
    INDEX_TRANSLATE_9B_BF16,
    INDEX_TRANSLATE_9B_FP8,
    INDEX_TRANSLATE_9B_FP4,
    INDEX_TRANSLATE_35B_A3B_BF16,
    INDEX_TRANSLATE_35B_A3B_FP8,
    INDEX_TRANSLATE_35B_A3B_FP4,
    HYMT2_1_8B_IQ2_M,
    HYMT2_1_8B_Q3_K_M,
    HYMT2_1_8B_Q4_K_M,
    HYMT2_7B_Q4_K_M,
    QWEN3_ASR_0_6B_HF,
    QWEN3_ASR_1_7B_HF,
    SENSEVOICE_SMALL,
)
from .models.manager import (ModelDiskSpaceError, ModelIntegrityError, ModelManager,
                             ModelSpec, ModelStorageError)
from .models.hymt3_catalog import (
    HYMT3_GGUF_SPECS,
    HYMT3_LANGUAGE_NAMES,
    HYMT3_NAMES,
    HYMT3_TRANSFORMERS_SPECS,
)
from .models.hymt3_onnx_catalog import HYMT3_ONNX_NAMES, HYMT3_ONNX_SPECS
from .models.hymt2_official_catalog import (
    HYMT2_ADDITIONAL_GGUF_SPECS,
    HYMT2_ADDITIONAL_NAMES,
    HYMT2_TRANSFORMERS_SPECS,
)
from .models.mt_expansion_catalog import (
    HYMT2_COMMUNITY_GGUF_SPECS,
    HYMT2_COMMUNITY_NAMES,
    HYMT3_COMMUNITY_GGUF_SPECS,
    HYMT3_COMMUNITY_NAMES,
    INDEX_TRANSLATE_ADDITIONAL_GGUF_SPECS,
    INDEX_TRANSLATE_ADDITIONAL_NAMES,
)
from .models.index_omni_catalog import (
    INDEX_NAILONG_GGUF_SPECS,
    INDEX_NAILONG_NAMES,
    INDEX_NAILONG_PYTORCH_NAMES,
    INDEX_NAILONG_PYTORCH_SPECS,
    INDEX_TRANSLATE_OMNI_GGUF_SPECS,
    INDEX_TRANSLATE_OMNI_NAMES,
)
from .models.ocr_catalog import (BABERU_OCR_IDS, COMIC_DETECTOR_IDS,
                                COMIC_DETECTOR_NAMES, COMIC_DETECTOR_SPECS,
                                RFDETR_SEG_IDS, RFDETR_SEG_NAMES,
                                RFDETR_SEG_SPECS,
                                LAMA_ONNX, LAMA_ONNX_ID, LAMA_MANGA_ONNX, LAMA_MANGA_ONNX_ID,
                                ANGLENET, ANGLENET_ID, COMIC_FONT_CLASSIFIER, COMIC_FONT_CLASSIFIER_ID, COMIC_YUZU_FONT, COMIC_YUZU_FONT_ID)
from .models.inpaint_catalog import INPAINT_RESOURCE_ID, LAMA_MANGA
from .models.ocr_catalog import (OCR_RESOURCE_ID, PP_OCRV5_MOBILE, PPOCRV6_IDS, PPOCRV6_DETECTORS,
                                 PADDLEOCR_VL, PADDLEOCR_VL_GENERATION_CONFIG,
                                 PADDLEOCR_VL_GENERATION_ENTRY,
                                 OCR_SPECS, OCR_LANGUAGES, OCR_NAMES)
from .models.crisp_catalog import (ADDITIONAL_TTS_NAMES, ADDITIONAL_TTS_SPECS, CRISP_ASR_SPECS,
                                   QWEN3_TTS_NAMES, QWEN3_TTS_SPECS)
from .models.asr_expansion_catalog import (
    FUN_ASR_PYTORCH_LANGUAGES,
    FUN_ASR_PYTORCH_NAMES,
    FUN_ASR_PYTORCH_SPECS,
)
from .models.qwen35_catalog import QWEN35_NAMES, QWEN35_SPECS
from .models.qwen_gguf_catalog import QWEN3_ASR_GGUF_NAMES, QWEN3_ASR_GGUF_SPECS
from .models.workspace_catalog import (
    HUNYUAN_OCR_GGUF_SPECS, HUNYUAN_OCR_PYTORCH, MOSS_TTS, PRESET_NAMES,
    TRANSLATEGEMMA_LANGUAGES, TRANSLATEGEMMA_ALL, TRANSLATEGEMMA_PYTORCH_SPECS, TRANSLATEGEMMA_ONNX_SPECS,
    HAAS_SPECS, HAAS_TORCH, HAAS_ONNX,
    MOSS_ASR_SPECS, MOSS_ASR_PYTORCH, MOSS_ASR_ONNX, MOSS_ASR_LANGUAGES,
    WHISPER_LANGUAGES, WHISPER_ALL, WHISPER_PYTORCH_SPECS, WHISPER_ONNX_SPECS,
)
from .models.kokoro_catalog import KOKORO_LANGUAGES, KOKORO_NAMES, KOKORO_PYTORCH_SPEC, KOKORO_SPECS
from .models.piper_onnx_catalog import PIPER_ONNX_LANGUAGES, PIPER_ONNX_NAMES, PIPER_ONNX_SPECS
from .optional_components import (
    COMPONENTS, OPENCV, cleanup_removed_opencv, component_ready, install_component, remove_opencv, tts_components,
)
from .models.speech_vision_expansion_catalog import (
    MANGA_OCR_PYTORCH,
    PIPER_MULTILINGUAL_ONNX_LANGUAGES,
    PIPER_MULTILINGUAL_ONNX_NAMES,
    PIPER_MULTILINGUAL_ONNX_SPECS,
    VIBEVOICE_ASR_GGUF_SPECS,
    VIBEVOICE_ASR_PYTORCH,
)
from .models.registry import CustomFile, CustomModelEntry, CustomModelRegistry
from .local_models import declared_languages_from_snapshot
from .protocol import (
    ModelConfiguration,
    NetworkSettings,
    ResourceChangedEvent,
    ResourceRecord,
)
from .model_capabilities import (
    LANGUAGE_CODES,
    FUN_ASR_NANO_LANGUAGES,
    MIMO_ASR_LANGUAGES,
    QWEN_LANGUAGES,
    VIBEVOICE_ASR_LANGUAGES,
    normalize,
    configuration_engine,
    has_language_selection,
    recognition_configuration,
    translation_configuration,
    supports_translation,
)
from .hub import HYMT2_LANGUAGES
from .translation.index_translate import LANGUAGE_NAMES as INDEX_TRANSLATE_LANGUAGE_NAMES

INDEX_TRANSLATE_SPECS = (INDEX_TRANSLATE_2B_Q4_K_M, INDEX_TRANSLATE_9B_Q4_K_M, INDEX_TRANSLATE_35B_A3B_Q4_K_M)
INDEX_TRANSLATE_RESOURCE_IDS = tuple(
    spec.model_id for spec in (
        *INDEX_TRANSLATE_SPECS,
        *INDEX_TRANSLATE_ADDITIONAL_GGUF_SPECS,
        *INDEX_TRANSLATE_OMNI_GGUF_SPECS,
        *INDEX_NAILONG_GGUF_SPECS,
    )
)
INDEX_TRANSLATE_TRANSFORMERS_SPECS = (
    INDEX_TRANSLATE_2B_BF16, INDEX_TRANSLATE_2B_FP8, INDEX_TRANSLATE_2B_FP4,
    INDEX_TRANSLATE_9B_BF16, INDEX_TRANSLATE_9B_FP8, INDEX_TRANSLATE_9B_FP4,
    INDEX_TRANSLATE_35B_A3B_BF16, INDEX_TRANSLATE_35B_A3B_FP8, INDEX_TRANSLATE_35B_A3B_FP4,
)
INDEX_TRANSLATE_TRANSFORMERS_IDS = tuple(spec.model_id for spec in INDEX_TRANSLATE_TRANSFORMERS_SPECS)
INDEX_NAILONG_PYTORCH_IDS = tuple(spec.model_id for spec in INDEX_NAILONG_PYTORCH_SPECS)


QWEN_RESOURCE_ID = QWEN3_ASR_1_7B_HF.model_id
QWEN_06B_RESOURCE_ID = QWEN3_ASR_0_6B_HF.model_id
SENSEVOICE_RESOURCE_ID = SENSEVOICE_SMALL.model_id
HYMT2_RESOURCE_ID = HYMT2_1_8B_Q4_K_M.model_id
HYMT2_Q3_RESOURCE_ID = HYMT2_1_8B_Q3_K_M.model_id
HYMT2_IQ2_RESOURCE_ID = HYMT2_1_8B_IQ2_M.model_id
HYMT2_7B_RESOURCE_ID = HYMT2_7B_Q4_K_M.model_id
_LEGACY_M2M100_DIRECTORY = "m2m100-418m"

# The selected family and quantization share the same llama-server lifecycle.
HYMT2_RESOURCE_IDS = (HYMT2_RESOURCE_ID, HYMT2_Q3_RESOURCE_ID, HYMT2_IQ2_RESOURCE_ID, HYMT2_7B_RESOURCE_ID)
HYMT2_ADDITIONAL_GGUF_IDS = tuple(spec.model_id for spec in HYMT2_ADDITIONAL_GGUF_SPECS)
HYMT2_COMMUNITY_GGUF_IDS = tuple(spec.model_id for spec in HYMT2_COMMUNITY_GGUF_SPECS)
HYMT2_TRANSFORMERS_IDS = tuple(spec.model_id for spec in HYMT2_TRANSFORMERS_SPECS)
HYMT3_GGUF_IDS = tuple(spec.model_id for spec in HYMT3_GGUF_SPECS)
HYMT3_COMMUNITY_GGUF_IDS = tuple(spec.model_id for spec in HYMT3_COMMUNITY_GGUF_SPECS)
HYMT3_TRANSFORMERS_IDS = tuple(spec.model_id for spec in HYMT3_TRANSFORMERS_SPECS)
HYMT3_ONNX_IDS = tuple(spec.model_id for spec in HYMT3_ONNX_SPECS)
VIBEVOICE_ASR_GGUF_IDS = tuple(spec.model_id for spec in VIBEVOICE_ASR_GGUF_SPECS)
VIBEVOICE_ASR_PYTORCH_ID = VIBEVOICE_ASR_PYTORCH.model_id
MANGA_OCR_PYTORCH_ID = MANGA_OCR_PYTORCH.model_id
PIPER_MULTILINGUAL_ONNX_IDS = tuple(
    spec.model_id for spec in PIPER_MULTILINGUAL_ONNX_SPECS
)

# Legacy recognition model directories and leftover files, only ever removed by exact known name.
_LEGACY_ASR_DIRS = (
    "faster-whisper-small",
)
_LEGACY_ASR_LEFTOVERS = (
    ".sherpa-zh-en-small.part",
    ".sensevoice-small.part",
    ".faster-whisper-small.part",
    ".faster-whisper-small.corrupt",
)


_RETIRED_ASR_MODEL_DIRECTORIES = (
    "sherpa-onnx-streaming-zipformer-small-bilingual-zh-en-2023-02-16",
    "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17",
    "qwen3-asr-0.6b-onnx-int8",
    "qwen3-asr-1.7b-onnx-int8",
    "sensevoice-small-onnx-int8",
    "fun-asr-nano-2512-onnx-int8",
    "fun-asr-nano-2512-onnx-fp16",
    "fun-asr-nano-2512-onnx-fp32",
)


class ResourceActionError(RuntimeError):
    def __init__(self, code: str, details: dict[str, object] | None = None) -> None:
        super().__init__(code)
        self.code = code
        self.details = details


class ResourceOperationCancelled(RuntimeError):
    pass


@dataclass(frozen=True, slots=True)
class ResourceDefinition:
    resource_id: str
    kind: Literal["recognitionModel", "translationModel", "ttsModel", "ocrModel", "detectModel", "inpaintModel", "pythonComponent"]
    # Free-form, because a hub-installed model passes its adapter id straight through: the
    # built-ins below write their family or adapter id, and `llama.cpp` joins them
    # for a GGUF installed from the hub.
    provider: str
    name: str
    description: str
    languages: tuple[str, ...]
    download_bytes: int | None = None


@dataclass(slots=True)
class Operation:
    action: Literal["install", "remove"]
    state: Literal["running", "paused", "cancelling", "failed"] = "running"
    phase: Literal["resolve", "download", "verify", "install", "remove", "cleanup"] = "resolve"
    progress: float | None = None
    cancellable: bool = False
    error_code: str | None = None
    cancel_event: threading.Event | None = None
    resume_event: threading.Event | None = None
    download_bytes: int | None = None


def _definitions() -> tuple[ResourceDefinition, ...]:
    return (
        ResourceDefinition(
            QWEN_RESOURCE_ID,
            "recognitionModel",
            "qwen3-asr",
            "Qwen3-ASR 1.7B",
            "支持中文、英语、粤语等 30 种语言及 22 种中文方言语音识别。",
            tuple(normalize(code) for code in QWEN_LANGUAGES),
            4_087_646_324,
        ),
        ResourceDefinition(
            QWEN_06B_RESOURCE_ID,
            "recognitionModel",
            "qwen3-asr",
            "Qwen3-ASR 0.6B",
            "支持中文、英语、粤语等 30 种语言及 22 种中文方言语音识别。",
            tuple(normalize(code) for code in QWEN_LANGUAGES),
            1_576_381_331,
        ),
        ResourceDefinition(
            SENSEVOICE_RESOURCE_ID,
            "recognitionModel",
            "sensevoice",
            "SenseVoiceSmall",
            "支持普通话、粤语、英语、日语和韩语语音识别与语言检测。",
            ("zh", "en", "yue", "ja", "ko"),
            936_694_116,
        ),
        ResourceDefinition(
            HYMT2_RESOURCE_ID,
            "translationModel",
            "hymt2",
            "Hy-MT2 1.8B Q4_K_M",
            "Q4_K_M 量化版本；支持 33 种语言互译，另含藏语、哈萨克语、蒙古语、维吾尔语和粤语。",
            tuple(HYMT2_LANGUAGES),
            1_133_080_448,
        ),
        ResourceDefinition(
            HYMT2_Q3_RESOURCE_ID,
            "translationModel",
            "hymt2",
            "Hy-MT2 1.8B Q3_K_M",
            "Q3_K_M 量化版本；支持 33 种语言互译，另含藏语、哈萨克语、蒙古语、维吾尔语和粤语。",
            tuple(HYMT2_LANGUAGES),
            951_022_560,
        ),
        ResourceDefinition(
            HYMT2_IQ2_RESOURCE_ID,
            "translationModel",
            "hymt2",
            "Hy-MT2 1.8B UD-IQ2_M",
            "UD-IQ2_M 量化版本；支持 33 种语言互译，另含藏语、哈萨克语、蒙古语、维吾尔语和粤语。",
            tuple(HYMT2_LANGUAGES),
            722_666_176,
        ),
    )


RESOURCE_DEFINITIONS = _definitions() + tuple(
    ResourceDefinition(spec.model_id, "translationModel", "index-translate",
        f"Index-Translate {size} Q4_K_M", "官方 Q4_K_M 文本翻译模型。",
        tuple(INDEX_TRANSLATE_LANGUAGE_NAMES), sum(entry.size for entry in spec.files))
    for spec, size in zip(INDEX_TRANSLATE_SPECS, ("2B", "9B", "35B-A3B preview"))
) + tuple(
    ResourceDefinition(
        spec.model_id, "translationModel", "index-translate",
        INDEX_TRANSLATE_ADDITIONAL_NAMES[spec.model_id],
        "IndexTeam 官方 GGUF 文本及图像翻译模型，由 llama.cpp 运行。",
        tuple(INDEX_TRANSLATE_LANGUAGE_NAMES), spec.total_bytes,
    ) for spec in INDEX_TRANSLATE_ADDITIONAL_GGUF_SPECS
) + tuple(
    ResourceDefinition(
        spec.model_id, "translationModel", "index-translate",
        INDEX_TRANSLATE_OMNI_NAMES[spec.model_id],
        "IndexTeam 官方 Index-Translate Omni GGUF 文本及图像翻译模型，由 llama.cpp 运行。",
        tuple(INDEX_TRANSLATE_LANGUAGE_NAMES), spec.total_bytes,
    ) for spec in INDEX_TRANSLATE_OMNI_GGUF_SPECS
) + tuple(
    ResourceDefinition(
        spec.model_id, "translationModel", "index-translate",
        INDEX_NAILONG_NAMES[spec.model_id],
        "IndexTeam 官方 Index-Nailong GGUF 文本翻译模型，由 llama.cpp 运行。",
        tuple(INDEX_TRANSLATE_LANGUAGE_NAMES), spec.total_bytes,
    ) for spec in INDEX_NAILONG_GGUF_SPECS
) + tuple(
    ResourceDefinition(spec.model_id, "translationModel", "index-translate-transformers",
        f"Index-Translate {size} {precision}", description,
        tuple(INDEX_TRANSLATE_LANGUAGE_NAMES), spec.total_bytes)
    for spec, size, precision, description in zip(INDEX_TRANSLATE_TRANSFORMERS_SPECS,
        ("2B",)*3 + ("9B",)*3 + ("35B-A3B preview",)*3,
        ("BF16", "FP8", "FP4")*3, (
            "官方 BF16 原始权重；PyTorch Transformers 推理。",
            "官方 FP8 权重；需要 compressed-tensors 组件，非支持硬件可能回退到解压执行。",
            "官方 NVFP4 权重；需 compressed-tensors，完整 4-bit 加速要求 NVIDIA Blackwell。",
        )*3)
) + tuple(
    ResourceDefinition(
        spec.model_id, "translationModel", "transformers-causal",
        INDEX_NAILONG_PYTORCH_NAMES[spec.model_id],
        "IndexTeam 官方 Index-Nailong PyTorch 文本翻译模型，由 Transformers 运行。",
        tuple(INDEX_TRANSLATE_LANGUAGE_NAMES), spec.total_bytes,
    ) for spec in INDEX_NAILONG_PYTORCH_SPECS
) + tuple(
    ResourceDefinition(spec.model_id, "recognitionModel", "llama-asr",
        QWEN3_ASR_GGUF_NAMES[spec.model_id],
        "Qwen3-ASR GGUF 权重，附带音频投影文件。", tuple(normalize(code) for code in QWEN_LANGUAGES), spec.total_bytes)
    for spec in QWEN3_ASR_GGUF_SPECS
) + tuple(
    ResourceDefinition(
        spec.model_id,
        "recognitionModel",
        "funasr",
        FUN_ASR_PYTORCH_NAMES[spec.model_id],
        "FunAudioLLM 官方 PyTorch 语音识别模型，由 FunASR AutoModel 运行。",
        tuple(normalize(code) for code in FUN_ASR_PYTORCH_LANGUAGES[spec.model_id]),
        spec.total_bytes,
    )
    for spec in FUN_ASR_PYTORCH_SPECS
) + tuple(
    ResourceDefinition(
        spec.model_id,
        "recognitionModel",
        "llama-asr",
        "VibeVoice-ASR 8B " + (
            "Q4_K_M" if spec.model_id.endswith("q4-k-m")
            else "Q8_0" if spec.model_id.endswith("q8-0")
            else "BF16"
        ),
        "VibeVoice-ASR GGUF 权重，附带音频投影文件，由 llama.cpp 运行。",
        tuple(VIBEVOICE_ASR_LANGUAGES),
        spec.total_bytes,
    )
    for spec in VIBEVOICE_ASR_GGUF_SPECS
) + (
    ResourceDefinition(
        VIBEVOICE_ASR_PYTORCH_ID,
        "recognitionModel",
        "vibevoice-transformers",
        "VibeVoice-ASR 8B BF16 · PyTorch",
        "Microsoft 官方 VibeVoice-ASR PyTorch 权重，由 Transformers 运行。",
        tuple(VIBEVOICE_ASR_LANGUAGES),
        VIBEVOICE_ASR_PYTORCH.total_bytes,
    ),
) + tuple(
    ResourceDefinition(spec.model_id, "recognitionModel", "crisp-asr",
        ("Fun-ASR Nano" if spec.model_id.startswith("fun-") else "VibeVoice-ASR" if spec.model_id.startswith("vibevoice-") else "MiMo-V2.5-ASR" if spec.model_id.startswith("mimo-") else "SenseVoiceSmall" if spec.model_id.startswith("sensevoice-") else f"Qwen3-ASR {'0.6B' if '-0.6b-' in spec.model_id else '1.7B'}") + " " + ("Q4_K" if spec.model_id.endswith("q4-k") else "Q8_0" if spec.model_id.endswith("q8-0") else "F16"),
        ("Fun-ASR Nano 支持中文、英语、日语及中文方言。" if spec.model_id.startswith("fun-") else "VibeVoice-ASR 支持 48 种语言并可自动检测。" if spec.model_id.startswith("vibevoice-") else "MiMo-V2.5-ASR 支持中文（含多种方言）、英语及中英混说，可自动检测。" if spec.model_id.startswith("mimo-") else "CrispASR GGUF 语音识别模型。"),
        tuple(normalize(code) for code in QWEN_LANGUAGES) if spec.model_id.startswith("qwen3-") else ("zh", "en", "yue", "ja", "ko") if spec.model_id.startswith("sensevoice-") else tuple(FUN_ASR_NANO_LANGUAGES) if spec.model_id.startswith("fun-") else tuple(VIBEVOICE_ASR_LANGUAGES) if spec.model_id.startswith("vibevoice-") else tuple(MIMO_ASR_LANGUAGES), spec.total_bytes)
    for spec in CRISP_ASR_SPECS
) + (ResourceDefinition(HYMT2_7B_RESOURCE_ID, "translationModel", "hymt2",
    "Hy-MT2 7B Q4_K_M", "腾讯官方 7B Q4_K_M 多语言翻译模型。",
    tuple(HYMT2_LANGUAGES), HYMT2_7B_Q4_K_M.total_bytes),) + tuple(
    ResourceDefinition(
        spec.model_id, "translationModel", "hymt2", HYMT2_ADDITIONAL_NAMES[spec.model_id],
        "腾讯官方 Hy-MT2 GGUF 翻译模型，由 llama.cpp 运行。",
        tuple(HYMT2_LANGUAGES), spec.total_bytes,
    ) for spec in HYMT2_ADDITIONAL_GGUF_SPECS
) + tuple(
    ResourceDefinition(
        spec.model_id, "translationModel", "hymt2", HYMT2_COMMUNITY_NAMES[spec.model_id],
        "社区发布的 Hy-MT2 标准 GGUF 量化，由 llama.cpp 运行。",
        tuple(HYMT2_LANGUAGES), spec.total_bytes,
    ) for spec in HYMT2_COMMUNITY_GGUF_SPECS
) + tuple(
    ResourceDefinition(
        spec.model_id, "translationModel", "transformers-causal", HYMT2_ADDITIONAL_NAMES[spec.model_id],
        ("腾讯官方 Hy-MT2 FP8 翻译模型；加载时可能按 BF16 容量占用内存。"
         if spec.model_id.endswith("-fp8") else
         "腾讯官方 Hy-MT2 BF16 翻译模型，由 PyTorch Transformers 运行。"),
        tuple(HYMT2_LANGUAGES), spec.total_bytes,
    ) for spec in HYMT2_TRANSFORMERS_SPECS
) + tuple(
    ResourceDefinition(
        spec.model_id, "translationModel", "hymt3", HYMT3_NAMES[spec.model_id],
        "腾讯官方 Hy-MT3 GGUF 翻译模型；支持 102 种语言，由 llama.cpp 运行。",
        tuple(HYMT3_LANGUAGE_NAMES), spec.total_bytes,
    ) for spec in HYMT3_GGUF_SPECS
) + tuple(
    ResourceDefinition(
        spec.model_id, "translationModel", "hymt3", HYMT3_COMMUNITY_NAMES[spec.model_id],
        "社区发布的 Hy-MT3 标准 GGUF 量化，由 llama.cpp 运行。",
        tuple(HYMT3_LANGUAGE_NAMES), spec.total_bytes,
    ) for spec in HYMT3_COMMUNITY_GGUF_SPECS
) + tuple(
    ResourceDefinition(
        spec.model_id, "translationModel", "transformers-causal", HYMT3_NAMES[spec.model_id],
        ("腾讯官方 Hy-MT3 FP8 翻译模型；支持 102 种语言，需要兼容的 PyTorch 硬件。"
         if spec.model_id.endswith("-fp8") else
         "腾讯官方 Hy-MT3 BF16 翻译模型；支持 102 种语言，由 PyTorch Transformers 运行。"),
        tuple(HYMT3_LANGUAGE_NAMES), spec.total_bytes,
    ) for spec in HYMT3_TRANSFORMERS_SPECS
) + tuple(
    ResourceDefinition(
        spec.model_id, "translationModel", "onnx-causal", HYMT3_ONNX_NAMES[spec.model_id],
        "Hy-MT3 1.8B Q4F16 ONNX 翻译模型，由 ONNX Runtime 运行。",
        tuple(HYMT3_LANGUAGE_NAMES), spec.total_bytes,
    ) for spec in HYMT3_ONNX_SPECS
) + tuple(
    ResourceDefinition(
        spec.model_id, "ttsModel",
        "crisp-asr" if "-crisp-" in spec.model_id else "llama.cpp" if "-llama-" in spec.model_id else "transformers-causal",
        QWEN3_TTS_NAMES[spec.model_id],
        "Qwen3-TTS 多语言语音合成模型。",
        ("zh", "en", "ja", "ko", "de", "fr", "ru", "pt", "es", "it"),
        spec.total_bytes,
    )
    for spec in QWEN3_TTS_SPECS
) + tuple(
    ResourceDefinition(
        spec.model_id, "ttsModel", "llama.cpp" if "-llama-" in spec.model_id else "crisp-tts",
        ADDITIONAL_TTS_NAMES[spec.model_id],
        ("Kokoro-82M 轻量语音合成模型；llama.cpp 权重内置可选音色。"
         if "kokoro-llama" in spec.model_id
         else "Kokoro-82M 多语言轻量语音合成模型；当前预装 af_heart 英语音色。" if "kokoro" in spec.model_id
         else "Piper 自包含单音色轻量语音合成模型，文件小、合成速度快。" if "piper" in spec.model_id
         else "CosyVoice3 0.5B 支持 9 种语言及 18 种中文方言的本地语音合成模型。"),
        (("en",) if "kokoro-llama" in spec.model_id
         else ("en", "es", "fr", "hi", "it", "ja", "pt", "zh") if "kokoro" in spec.model_id
         else ("de",) if "piper-crisp-de-de" in spec.model_id
         else ("en",) if "piper" in spec.model_id
         else ("zh", "en", "ja", "ko", "de", "fr", "es", "it", "ru")),
        spec.total_bytes,
    ) for spec in ADDITIONAL_TTS_SPECS
) + tuple(
    ResourceDefinition(
        spec.model_id, "ttsModel", "piper-onnx", PIPER_ONNX_NAMES[spec.model_id],
        "Piper 官方 ONNX 单音色语音合成模型，由 ONNX Runtime 运行。",
        PIPER_ONNX_LANGUAGES[spec.model_id], spec.total_bytes,
    ) for spec in PIPER_ONNX_SPECS
) + tuple(
    ResourceDefinition(
        spec.model_id,
        "ttsModel",
        "piper-onnx",
        PIPER_MULTILINGUAL_ONNX_NAMES[spec.model_id],
        "Piper 官方多语言 ONNX 单音色语音合成模型，由 ONNX Runtime 运行。",
        PIPER_MULTILINGUAL_ONNX_LANGUAGES[spec.model_id],
        spec.total_bytes,
    )
    for spec in PIPER_MULTILINGUAL_ONNX_SPECS
) + tuple(
    ResourceDefinition(
        spec.model_id, "ttsModel",
        "kokoro-pytorch" if spec is KOKORO_PYTORCH_SPEC else "kokoro-onnx",
        KOKORO_NAMES[spec.model_id],
        "Kokoro-82M 英语语音合成模型，内置 28 个美式与英式英语音色。",
        KOKORO_LANGUAGES[spec.model_id], spec.total_bytes,
    ) for spec in KOKORO_SPECS
) + tuple(
    ResourceDefinition(
        spec.model_id, "translationModel", "llama.cpp", QWEN35_NAMES[spec.model_id],
        "Qwen3.5 多语言文本 GGUF，提供多种参数规模与量化，由 llama.cpp 本地运行。",
        tuple(sorted(LANGUAGE_CODES)), spec.total_bytes,
    ) for spec in QWEN35_SPECS
) + tuple(ResourceDefinition(
    spec.model_id, "detectModel" if spec in PPOCRV6_DETECTORS else "ocrModel",
    ("hunyuan-ocr-pytorch" if spec == HUNYUAN_OCR_PYTORCH else
     "hunyuan-ocr" if spec in HUNYUAN_OCR_GGUF_SPECS else
     "manga-ocr" if spec.model_id == "manga-ocr-onnx" else
     "baberu" if spec.model_id in BABERU_OCR_IDS else
     "pp-ocrv6-pytorch" if spec.model_id in PPOCRV6_IDS and spec.model_id.endswith("-pytorch") else
     "pp-ocrv6" if spec.model_id in PPOCRV6_IDS or spec in PPOCRV6_DETECTORS else
     "paddleocr-vl" if spec.model_id == "paddleocr-vl-1.6-onnx" else "pp-ocrv5"),
    OCR_NAMES[spec.model_id],
    ("HunyuanOCR 1B PyTorch." if spec == HUNYUAN_OCR_PYTORCH else
     "HunyuanOCR GGUF with vision projector." if spec in HUNYUAN_OCR_GGUF_SPECS else
     "Japanese manga text recognition. Model weights: Apache-2.0." if spec.model_id == "manga-ocr-onnx" else
     "Baberu OCR multilingual manga recognition. Model weights: Apache-2.0." if spec.model_id in BABERU_OCR_IDS else
     ("PP-OCRv6 text recognition via PyTorch Transformers. Model weights: Apache-2.0."
      if spec.model_id.endswith("-pytorch") else
     "PP-OCRv6 text recognition via ONNX Runtime. Model weights: Apache-2.0.") if spec.model_id in PPOCRV6_IDS else
     "PP-OCRv6 text detection via ONNX Runtime. Model weights: Apache-2.0." if spec in PPOCRV6_DETECTORS else
     "Experimental PaddleOCR-VL 1.6 ONNX vision-language recognition. Model weights: Apache-2.0." if spec.model_id == "paddleocr-vl-1.6-onnx" else
     "PP-OCRv5 mobile multilingual OCR model. Model weights: Apache-2.0."),
    OCR_LANGUAGES[spec.model_id], spec.total_bytes,
) for spec in OCR_SPECS.values()) + (ResourceDefinition(
    MANGA_OCR_PYTORCH_ID, "ocrModel", "manga-ocr-pytorch", "Manga OCR · PyTorch",
    "Japanese manga paragraph recognition via PyTorch Transformers. Model weights: Apache-2.0.",
    ("ja",), MANGA_OCR_PYTORCH.total_bytes,
), ResourceDefinition(
    INPAINT_RESOURCE_ID, "inpaintModel", "lama", "LaMA Manga",
    "Manga and anime image inpainting (local PyTorch). Model weights: Apache-2.0.", (), LAMA_MANGA.total_bytes,
)) + tuple(
    ResourceDefinition(
        spec.model_id, "detectModel", "rtdetr", COMIC_DETECTOR_NAMES[spec.model_id],
        "Comic lettering detection (local ONNX Runtime). Model weights: Apache-2.0.",
        (), spec.total_bytes,
    ) for spec in COMIC_DETECTOR_SPECS
) + tuple(
    ResourceDefinition(
        spec.model_id, "detectModel", "rfdetr-seg", RFDETR_SEG_NAMES[spec.model_id],
        "Optional manga layout segmentation; weights have academic, non-commercial restrictions (Manga109). Not downloaded automatically.",
        (), spec.total_bytes,
    ) for spec in RFDETR_SEG_SPECS
) + (ResourceDefinition(
    LAMA_ONNX_ID, "inpaintModel", "lama-onnx", "LaMa (ONNX)",
    "General-purpose image inpainting via OpenCV's ONNX model. Model weights: Apache-2.0.", (), LAMA_ONNX.total_bytes,
), ResourceDefinition(
    LAMA_MANGA_ONNX_ID, "inpaintModel", "lama-manga-onnx", "LaMa Manga (ONNX)",
    "Manga-oriented image inpainting via ONNX Runtime. Model weights: Apache-2.0.", (), LAMA_MANGA_ONNX.total_bytes,
), ResourceDefinition(
    ANGLENET_ID, "detectModel", "anglenet", "AngleNet",
    "Optional text angle estimation for comic typesetting. Model weights: Apache-2.0.", (), ANGLENET.total_bytes,
), ResourceDefinition(
    COMIC_FONT_CLASSIFIER_ID, "detectModel", "font-classifier", "Storia Font Classifier (ONNX)",
    "Latin lettering font-family suggestions. Model weights: MIT.", (), COMIC_FONT_CLASSIFIER.total_bytes,
), ResourceDefinition(
    COMIC_YUZU_FONT_ID, "detectModel", "font-classifier", "YuzuMarker Font Detection (ONNX)",
    "Manga font-family and lettering attribute recognition. Model weights: MIT.", (), COMIC_YUZU_FONT.total_bytes,
), ResourceDefinition(
    MOSS_TTS.model_id, "ttsModel", "moss-tts-onnx", PRESET_NAMES[MOSS_TTS.model_id],
    "OpenMOSS Nano speech synthesis with audio tokenizer.", ("zh", "en", "ja"), MOSS_TTS.total_bytes,
)) + tuple(
    ResourceDefinition(spec.model_id, "recognitionModel",
                       "transformers-asr" if spec in WHISPER_PYTORCH_SPECS else
                       "whisper-onnx" if spec in WHISPER_ONNX_SPECS else "crisp-asr",
                       PRESET_NAMES[spec.model_id],
                       "OpenAI Whisper multilingual speech recognition.", WHISPER_LANGUAGES, spec.total_bytes)
    for spec in WHISPER_ALL
) + tuple(
    ResourceDefinition(spec.model_id, "recognitionModel",
                       "moss-asr-pytorch" if spec == MOSS_ASR_PYTORCH else
                       "moss-asr-onnx" if spec == MOSS_ASR_ONNX else "crisp-asr",
                       PRESET_NAMES[spec.model_id], "OpenMOSS multilingual speech transcription.",
                       MOSS_ASR_LANGUAGES, spec.total_bytes)
    for spec in MOSS_ASR_SPECS
) + tuple(
    ResourceDefinition(spec.model_id, "recognitionModel",
                       "haas-pytorch" if spec == HAAS_TORCH else
                       "haas-onnx" if spec in HAAS_ONNX else "crisp-asr",
                       PRESET_NAMES[spec.model_id], "Haas-ja-v1.0 Japanese speech recognition.",
                       ("ja",), spec.total_bytes)
    for spec in HAAS_SPECS
) + tuple(
    ResourceDefinition(spec.model_id, "translationModel",
                       "onnx-causal" if spec in TRANSLATEGEMMA_ONNX_SPECS else
                       "transformers-causal" if spec in TRANSLATEGEMMA_PYTORCH_SPECS else "llama.cpp",
                       PRESET_NAMES[spec.model_id], "Google TranslateGemma.", TRANSLATEGEMMA_LANGUAGES, spec.total_bytes)
    for spec in TRANSLATEGEMMA_ALL
)
RESOURCE_BY_ID = {item.resource_id: item for item in RESOURCE_DEFINITIONS}


def _directory_size(path: Path) -> int:
    if not path.exists():
        return 0
    total = 0
    for item in path.rglob("*"):
        try:
            if item.is_file():
                total += item.stat().st_size
        except OSError:
            continue
    return total


class ResourceManager:
    def __init__(self, model_root: Path, emit) -> None:
        self.model_root = model_root.resolve()
        cleanup_removed_opencv(self.model_root)
        self.models = ModelManager(self.model_root)
        self.emit = emit
        self.operations: dict[str, Operation] = {}
        self.tasks: dict[str, asyncio.Task[None]] = {}
        try:
            if self.models.supplement_root_file(
                PADDLEOCR_VL,
                PADDLEOCR_VL_GENERATION_ENTRY,
                PADDLEOCR_VL_GENERATION_CONFIG,
            ):
                write_diagnostic("engine", "model.upgrade.complete", {
                    "modelId": PADDLEOCR_VL.model_id,
                    "file": PADDLEOCR_VL_GENERATION_ENTRY.path,
                })
        except (OSError, ModelIntegrityError) as error:
            write_diagnostic("engine", "model.upgrade.failed", {
                "modelId": PADDLEOCR_VL.model_id,
                **exception_fields(error),
            })
        retired_directories = (
            _LEGACY_M2M100_DIRECTORY,
            *_RETIRED_ASR_MODEL_DIRECTORIES,
            *(f".{name}.corrupt" for name in _RETIRED_ASR_MODEL_DIRECTORIES),
        )
        for directory in retired_directories:
            try:
                if self.models.remove_retired_directory(directory):
                    write_diagnostic("engine", "model.upgrade.complete", {
                        "modelId": directory,
                        "action": "remove",
                    })
            except (OSError, ModelStorageError) as error:
                write_diagnostic("engine", "model.upgrade.failed", {
                    "modelId": directory,
                    "action": "remove",
                    **exception_fields(error),
                })
        # Self-installed models live beside the built-in table, not inside it: the table is a
        # hand-maintained list of models the app ships with, and a user's own download is not
        # something it should have to learn about at build time.
        self.registry = CustomModelRegistry(self.model_root)
        # v1.2.3 could also register this removed loader. Retire its identity without treating
        # arbitrary custom directories as the old built-in directory above.
        for entry in self.registry.all():
            if entry.adapter_id == "m2m100":
                self.registry.remove(entry.resource_id)
        # Older local imports could not read the sidecar language declarations of GGUF
        # snapshots. Enrich those registry entries once at startup so users do not need
        # to remove and re-import an otherwise valid model to get the detected defaults.
        for entry in self.registry.all():
            if entry.languages:
                continue
            try:
                languages = declared_languages_from_snapshot(
                    self.model_root / entry.resolved_directory,
                    tuple(item.path for item in entry.files),
                )
            except (OSError, ValueError):
                continue
            if languages:
                self.registry.put(replace(entry, languages=languages))
        specs = [self._spec(item.resource_id) for item in RESOURCE_DEFINITIONS if item.kind not in ("ocrModel", "detectModel", "inpaintModel")]
        specs.extend(entry.spec() for entry in self.registry.all())
        self.models.cleanup_stale(specs)

    @property
    def qwen_path(self) -> Path:
        return self.model_root / QWEN_RESOURCE_ID

    def hymt2_gguf_path(self, resource_id: str = HYMT2_RESOURCE_ID) -> Path:
        """Absolute GGUF path for one Hy-MT2 quantization tier (the filename comes from the catalog spec)."""
        spec = self._spec(resource_id)
        entry = spec.files[0]
        return self.model_root / spec.directory / entry.path

    def translation_gguf_path(self, resource_id: str) -> Path:
        """Absolute path of the single GGUF a llama.cpp translation resource loads.
        """
        spec = self._spec(resource_id)
        if self.registry.get(resource_id) and spec.files[0].path.lower().endswith('.gguf'):
            return self.model_root / spec.directory / spec.files[0].path
        ggufs = [entry for entry in spec.files if entry.path.casefold().endswith(".gguf") and "mmproj-" not in Path(entry.path).name.casefold()]
        if not ggufs:
            raise ResourceActionError("invalidConfiguration", {"reason": "翻译模型资源里没有 GGUF 权重"})
        return self.model_root / spec.directory / ggufs[0].path

    def audio_projector_path(self, resource_id: str) -> Path:
        spec = self._spec(resource_id)
        projectors = [entry for entry in spec.files if "mmproj-" in Path(entry.path).name.casefold() and entry.path.casefold().endswith(".gguf")]
        primary = Path(self.translation_gguf_path(resource_id)).name
        matching = next((entry for entry in projectors if Path(entry.path).name.casefold() == ('mmproj-' + primary).casefold()), None)
        if matching is not None:
            return self.model_root / spec.directory / matching.path
        if len(projectors) != 1:
            raise ResourceActionError("invalidConfiguration", {"reason": "需要唯一的配套 mmproj 音频编码器"})
        return self.model_root / spec.directory / projectors[0].path

    def recognition_weight_path(self, resource_id: str) -> Path:
        spec = self._spec(resource_id)
        if self.registry.get(resource_id):
            return self.model_root / spec.directory / spec.files[0].path
        weight = next((entry for entry in spec.files if entry.path.lower().endswith(('.gguf', '.bin', '.ggml', '.ggmf'))
                       and not Path(entry.path).name.lower().startswith('voice-')
                       and not any(part in Path(entry.path).name.lower() for part in ('tokenizer', 'codec', 'mmproj'))), None)
        if weight is None:
            raise ResourceActionError('invalidConfiguration', {'reason': 'Missing native recognition weight'})
        return self.model_root / spec.directory / weight.path

    def translation_chat_template(self, resource_id: str) -> str | None:
        entry = self.registry.get(resource_id)
        if entry is None or entry.adapter_id not in ("llama.cpp", "llama-asr"):
            return None
        template = next((item for item in entry.files if item.path == "chat_template.jinja"), None)
        if template is None:
            return None
        path = self.model_path(resource_id) / template.path
        if not path.is_file() or path.stat().st_size > 1024 * 1024:
            raise ResourceActionError("invalidConfiguration", {"reason": "invalidChatTemplate"})
        return path.read_text(encoding="utf-8")

    def model_path(self, resource_id: str) -> Path:
        """Resource id → local model directory; unknown ids fail the definition lookup before reaching here."""
        return self.models.model_path(self._spec(resource_id))

    def adapter_for(self, resource_id: str) -> str | None:
        """The runtime adapter id a resource is loaded by, or ``None`` for a built-in id.

        Everything downstream now asks here instead, so a
        self-installed repo is dispatched by the adapter its own metadata selected.
        """
        entry = self.registry.get(resource_id)
        if entry is not None:
            return entry.adapter_id
        if resource_id in PRESET_NAMES:
            return RESOURCE_BY_ID[resource_id].provider
        if resource_id == SENSEVOICE_RESOURCE_ID:
            return "sensevoice"
        if resource_id in {spec.model_id for spec in CRISP_ASR_SPECS}:
            return "crisp-asr"
        if resource_id in {spec.model_id for spec in QWEN3_ASR_GGUF_SPECS}:
            return "llama-asr"
        if resource_id in {spec.model_id for spec in FUN_ASR_PYTORCH_SPECS}:
            return "funasr"
        if resource_id in VIBEVOICE_ASR_GGUF_IDS:
            return "llama-asr"
        if resource_id == VIBEVOICE_ASR_PYTORCH_ID:
            return "vibevoice-transformers"
        if resource_id in (QWEN_RESOURCE_ID, QWEN_06B_RESOURCE_ID):
            return "qwen3-asr"
        if resource_id in HYMT2_RESOURCE_IDS or resource_id in INDEX_TRANSLATE_RESOURCE_IDS:
            return "llama.cpp"
        if resource_id in HYMT2_ADDITIONAL_GGUF_IDS:
            return "llama.cpp"
        if resource_id in HYMT2_COMMUNITY_GGUF_IDS:
            return "llama.cpp"
        if resource_id in HYMT2_TRANSFORMERS_IDS:
            return "transformers-causal"
        if resource_id in HYMT3_GGUF_IDS:
            return "llama.cpp"
        if resource_id in HYMT3_COMMUNITY_GGUF_IDS:
            return "llama.cpp"
        if resource_id in HYMT3_TRANSFORMERS_IDS:
            return "transformers-causal"
        if resource_id in HYMT3_ONNX_IDS:
            return "onnx-causal"
        if resource_id in INDEX_TRANSLATE_TRANSFORMERS_IDS:
            return "index-translate-transformers"
        if resource_id in INDEX_NAILONG_PYTORCH_IDS:
            return "transformers-causal"
        if resource_id in {spec.model_id for spec in ADDITIONAL_TTS_SPECS}:
            return RESOURCE_BY_ID[resource_id].provider
        if resource_id in {spec.model_id for spec in PIPER_ONNX_SPECS}:
            return "piper-onnx"
        if resource_id in PIPER_MULTILINGUAL_ONNX_IDS:
            return "piper-onnx"
        if resource_id in {spec.model_id for spec in KOKORO_SPECS}:
            return "kokoro-pytorch" if resource_id == KOKORO_PYTORCH_SPEC.model_id else "kokoro-onnx"
        if resource_id == MANGA_OCR_PYTORCH_ID:
            return "manga-ocr-pytorch"
        return None

    def list(self) -> list[ResourceRecord]:
        return [self.record(item.resource_id) for item in RESOURCE_DEFINITIONS] + [
            self.record(entry.resource_id) for entry in self.registry.all()
        ] + [self.record(OPENCV)]

    @staticmethod
    def _components(definition: ResourceDefinition) -> tuple[str, ...]:
        if definition.kind in ("ocrModel", "detectModel", "inpaintModel"):
            return (OPENCV,)
        if definition.kind == "ttsModel":
            return tts_components(definition.resource_id, definition.provider)
        return ()

    def is_installed(self, resource_id: str) -> bool:
        definition = self._definition(resource_id)
        if definition.kind == "pythonComponent":
            return component_ready(self.model_root, resource_id)
        return (self.models.is_installed(self._spec(resource_id))
                and all(component_ready(self.model_root, component) for component in self._components(definition)))

    def is_registered(self, resource_id: str) -> bool:
        """Whether the id names a resource at all, without raising for one that does not.

        Search needs this: a repo that is not installed yet has no entry in the resource table,
        and asking whether its weights are on disk must answer "no", not fail the whole search.
        """
        return resource_id in RESOURCE_BY_ID or self.registry.get(resource_id) is not None

    def record(self, resource_id: str) -> ResourceRecord:
        definition = self._definition(resource_id)
        installed = self.is_installed(resource_id)
        installed_bytes = (definition.download_bytes if installed else 0) if definition.kind == "pythonComponent" else (
            _directory_size(self.models.model_path(self._spec(resource_id)))
        )

        operation = self.operations.get(resource_id)
        download_bytes = definition.download_bytes
        if definition.kind == "ttsModel" and self._components(definition):
            spec = self._spec(resource_id)
            missing_bytes = sum(COMPONENTS[component].bytes for component in self._components(definition)
                                if not component_ready(self.model_root, component))
            if not self.models.is_installed(spec):
                download_bytes = spec.total_bytes + missing_bytes
            elif missing_bytes:
                download_bytes = missing_bytes
        record = ResourceRecord(
            resourceId=resource_id,
            kind=definition.kind,
            provider=definition.provider,
            name=definition.name,
            description=definition.description,
            languages=list(definition.languages),
            configuration=self.configuration(resource_id),
            sourceLanguage=None,
            targetLanguage=None,
            installed=installed,
            installedBytes=installed_bytes,
            downloadBytes=(operation.download_bytes if operation and operation.download_bytes is not None
                           else download_bytes),
            state=operation.state if operation else "idle",
            phase=operation.phase if operation else None,
            progress=operation.progress if operation else None,
            cancellable=operation.cancellable if operation else False,
            errorCode=operation.error_code if operation else None,
        )
        if resource_id in OCR_SPECS or resource_id in COMIC_DETECTOR_IDS or resource_id in RFDETR_SEG_IDS or resource_id in (INPAINT_RESOURCE_ID,
                LAMA_ONNX_ID, LAMA_MANGA_ONNX_ID, ANGLENET_ID, COMIC_FONT_CLASSIFIER_ID, COMIC_YUZU_FONT_ID):
            from .backend.screen_ocr import read_ocr_state

            state = read_ocr_state(self.model_root, resource_id)
            if state:
                record = record.model_copy(update={
                    "state": state.get("state", "idle"), "phase": state.get("phase"),
                    "progress": state.get("progress"), "errorCode": state.get("error"),
                    "downloadBytes": state.get("downloadBytes", record.downloadBytes),
                    "cancellable": state.get("state") == "running",
                })
        return record

    async def manage(
        self, resource_id: str, action: Literal["install", "remove", "cancel", "pause", "resume"],
        network: NetworkSettings | None = None,
        download_source: str | None = None,
    ) -> ResourceRecord:
        self._definition(resource_id)
        if resource_id in OCR_SPECS or resource_id in COMIC_DETECTOR_IDS or resource_id in RFDETR_SEG_IDS or resource_id in (INPAINT_RESOURCE_ID,
                LAMA_ONNX_ID, LAMA_MANGA_ONNX_ID, ANGLENET_ID, COMIC_FONT_CLASSIFIER_ID, COMIC_YUZU_FONT_ID):
            # The private backend owns OCR leases and operations across both processes.
            raise ResourceActionError("invalidConfiguration", {"reason": "ocrManagedByBackend"})
        if action == "cancel":
            operation = self.operations.get(resource_id)
            if operation is not None and operation.state == "failed" and resource_id not in self.tasks:
                self.operations.pop(resource_id, None)
                self._emit_changed(resource_id)
                return self.record(resource_id)
            if operation is None or not operation.cancellable or operation.cancel_event is None:
                raise ResourceActionError("resourceBusy", {"reason": "operationNotCancellable"})
            operation.state = "cancelling"
            operation.phase = "cleanup"
            operation.cancel_event.set()
            self._emit_changed(resource_id)
            return self.record(resource_id)

        if action in ("pause", "resume"):
            operation = self.operations.get(resource_id)
            if operation is None or operation.action != "install" or operation.state not in ("running", "paused"):
                raise ResourceActionError("resourceBusy", {"reason": "operationNotPausable"})
            if action == "pause":
                operation.state = "paused"
                if operation.resume_event is not None:
                    operation.resume_event.clear()
            else:
                operation.state = "running"
                if operation.resume_event is not None:
                    operation.resume_event.set()
            self._emit_changed(resource_id)
            return self.record(resource_id)

        if resource_id in self.tasks:
            raise ResourceActionError("resourceBusy")
        if action == "install" and self.is_installed(resource_id):
            return self.record(resource_id)
        if action == "remove" and resource_id != OPENCV and not self.is_installed(resource_id) and self.registry.get(resource_id) is None:
            if not self.models.model_path(self._spec(resource_id)).exists():
                return self.record(resource_id)

        cancellable = action == "install"
        operation = Operation(
            action=action,
            phase="download" if action == "install" else "remove",
            progress=0.0 if action == "install" else None,
            cancellable=cancellable,
            cancel_event=threading.Event() if cancellable else None,
            resume_event=threading.Event() if cancellable else None,
        )
        if operation.resume_event is not None:
            operation.resume_event.set()
        self.operations[resource_id] = operation
        task = asyncio.create_task(self._run(resource_id, action, operation, network, download_source))
        self.tasks[resource_id] = task
        self._emit_changed(resource_id)
        return self.record(resource_id)

    async def _run(
        self,
        resource_id: str,
        action: Literal["install", "remove"],
        operation: Operation,
        network: NetworkSettings | None,
        download_source: str | None,
    ) -> None:
        original = self.record(resource_id)
        try:
            if action == "install":
                await self._install(resource_id, operation, network, download_source)
            else:
                await self._remove(resource_id)
        except ResourceOperationCancelled:
            self.operations.pop(resource_id, None)
        except Exception as error:
            write_diagnostic("engine", "model.operation.failed", {
                "resourceId": resource_id, "action": action, "source": download_source,
                **exception_fields(error),
            })
            operation.state = "failed"
            operation.cancellable = False
            operation.error_code = self._error_code(error)
        else:
            self.operations.pop(resource_id, None)
        finally:
            self.tasks.pop(resource_id, None)
            if action == "remove" and operation.state != "failed" and self.registry.get(resource_id) is None:
                # The custom identity is gone. Emit its terminal snapshot without
                # looking it up again; phase=remove lets clients discard the row.
                self._emit_changed(resource_id, original.model_copy(update={
                    "installed": False, "installedBytes": 0, "state": "idle",
                    "phase": "remove", "progress": None, "cancellable": False, "errorCode": None,
                }))
            else:
                self._emit_changed(resource_id)

    async def _install(
        self, resource_id: str, operation: Operation, network: NetworkSettings | None,
        download_source: str | None,
    ) -> None:
        entry = self.registry.get(resource_id)
        spec = None if resource_id in COMPONENTS else self._spec(resource_id)
        model_installed = spec is not None and self.models.is_installed(spec)
        if entry is not None and entry.revision.startswith("local-") and not model_installed:
            raise ResourceActionError("resourceUnavailable", {"reason": "Local model files must be imported again; a local snapshot is not a downloadable Hub revision."})
        loop = asyncio.get_running_loop()
        last_progress_at = 0.0
        last_progress_bytes = -1

        def progress(current: int, total: int) -> None:
            nonlocal last_progress_at, last_progress_bytes
            self._wait_if_paused(operation)
            now = time.monotonic()
            if now - last_progress_at < 0.2 and not (current == total and current != last_progress_bytes):
                return
            last_progress_at, last_progress_bytes = now, current
            ratio = current / total if total else 0.0
            loop.call_soon_threadsafe(self._set_progress, resource_id, ratio)

        def on_phase(phase: str) -> None:
            self._wait_if_paused(operation)
            if phase not in ("download", "verify", "install"):
                return
            loop.call_soon_threadsafe(self._set_phase, resource_id, phase)

        if resource_id in COMPONENTS:
            await asyncio.to_thread(install_component, self.model_root, resource_id, progress, on_phase, network)
            return
        components = [component for component in self._components(self._definition(resource_id))
                      if not component_ready(self.model_root, component)]
        component_bytes = sum(COMPONENTS[component].bytes for component in components)
        if components:
            total_bytes = component_bytes + (0 if model_installed else spec.total_bytes)
            operation.download_bytes = total_bytes
            completed = 0
            for component in components:
                await asyncio.to_thread(
                    install_component, self.model_root, component,
                    lambda current, _total: progress(completed + current, total_bytes), on_phase, network,
                )
                completed += COMPONENTS[component].bytes
                progress(completed, total_bytes)
        if not model_installed:
            await asyncio.to_thread(
                self.models.ensure, spec,
                lambda current, total: progress(component_bytes + current, component_bytes + total),
                on_phase, network, download_source,
            )
        # clean up legacy resources once the install succeeds; a cleanup failure doesn't change the result.
        await asyncio.to_thread(self._cleanup_after_install, resource_id)

    @staticmethod
    def _wait_if_paused(operation: Operation) -> None:
        if operation.cancel_event and operation.cancel_event.is_set():
            raise ResourceOperationCancelled()
        if operation.resume_event is not None:
            while not operation.resume_event.wait(0.2):
                if operation.cancel_event and operation.cancel_event.is_set():
                    raise ResourceOperationCancelled()
        if operation.cancel_event and operation.cancel_event.is_set():
            raise ResourceOperationCancelled()

    def _cleanup_after_install(self, resource_id: str) -> None:
        """Remove legacy resources by exact known name; never scans, never touches unknown directories or Ollama."""
        try:
            # reinstalling under a new layout moves the old weights to .<dir>.corrupt,
            # so drop them as soon as the install succeeds.
            shutil.rmtree(
                self.model_root / f".{self._spec(resource_id).directory}.corrupt",
                ignore_errors=True,
            )
            if resource_id == QWEN_RESOURCE_ID:
                for name in _LEGACY_ASR_DIRS:
                    shutil.rmtree(self.model_root / name, ignore_errors=True)
                for name in _LEGACY_ASR_LEFTOVERS:
                    path = self.model_root / name
                    if path.is_dir():
                        shutil.rmtree(path, ignore_errors=True)
                    else:
                        path.unlink(missing_ok=True)
        except Exception:
            pass

    async def _remove(self, resource_id: str) -> None:
        if resource_id == OPENCV:
            await asyncio.to_thread(remove_opencv, self.model_root)
            return
        spec = self._spec(resource_id)
        try:
            await asyncio.to_thread(shutil.rmtree, self.models.model_path(spec))
        except FileNotFoundError:
            pass
        # A self-installed model is also an identity, not just a directory: keeping the registry
        # entry after the weights are gone would leave a row in the resource list that can never
        # become installed again and that nothing can install. Removing the weights without
        # removing the entry is the reverse mistake, so both happen together, and only for ids
        # the registry actually owns.
        if self.registry.get(resource_id) is not None:
            self.registry.remove(resource_id)

    def _set_progress(self, resource_id: str, progress: float) -> None:
        operation = self.operations.get(resource_id)
        if operation is None:
            return
        operation.progress = max(0.0, min(1.0, progress))
        self._emit_changed(resource_id)

    def _set_phase(self, resource_id: str, phase: Literal["download", "verify", "install"]) -> None:
        operation = self.operations.get(resource_id)
        if operation is None:
            return
        operation.phase = phase
        self._emit_changed(resource_id)

    def _emit_changed(self, resource_id: str, record: ResourceRecord | None = None) -> None:
        self.emit(
            ResourceChangedEvent(
                protocolVersion=1,
                type="resourceChanged",
                requestId=f"resource-{uuid4()}",
                resource=record if record is not None else self.record(resource_id),
            )
        )

    def _definition(self, resource_id: str) -> ResourceDefinition:
        if resource_id == OPENCV:
            component = COMPONENTS[OPENCV]
            return ResourceDefinition(resource_id, "pythonComponent", resource_id, component.name,
                                      "Image processing for screen and comic translation.", (), component.bytes)
        definition = RESOURCE_BY_ID.get(resource_id)
        if definition is not None:
            return definition
        entry = self.registry.get(resource_id)
        if entry is not None:
            return self._custom_definition(entry)
        raise ResourceActionError("resourceNotFound", {"resourceId": resource_id})

    def _custom_definition(self, entry: CustomModelEntry) -> ResourceDefinition:
        """A self-installed repo presented exactly like a built-in resource.

        The provider is the adapter id, which is the same value the loader dispatch keys on, so a
        record's ``provider`` and the runtime's actual choice cannot drift apart.
        """
        adapter = adapter_by_id(entry.adapter_id)
        label = adapter.label if adapter is not None else entry.adapter_id
        kind: Literal["recognitionModel", "translationModel", "ttsModel"] = (
            "recognitionModel" if entry.slot == "recognition" else "ttsModel" if entry.slot == "synthesis" else "translationModel"
        )
        if entry.adapter_id == "llama.cpp":
            description = (
                f"自 Hugging Face 安装：{entry.repo}，由 {label} 运行。"
                "翻译语言与方向以保存的模型配置为准。"
            )
        else:
            description = f"自 Hugging Face 安装：{entry.repo}，由 {label} 运行。"
        return ResourceDefinition(
            resource_id=entry.resource_id,
            kind=kind,
            provider=entry.adapter_id,
            name=entry.display_name,
            description=entry.description or (entry.display_name if entry.repo.startswith("local/") else entry.repo if entry.revision.startswith("local-") else description),
            languages=tuple(dict.fromkeys((entry.configuration.languages + entry.configuration.sourceLanguages + entry.configuration.targetLanguages) if entry.configuration else entry.languages)),
            download_bytes=entry.total_bytes,
        )

    def configuration(self, resource_id: str) -> ModelConfiguration | None:
        definition = RESOURCE_BY_ID.get(resource_id)
        if definition is None:
            entry = self.registry.get(resource_id)
            return entry.configuration if entry else None
        languages = list(definition.languages)
        if definition.kind == "recognitionModel":
            configuration = recognition_configuration(
                languages,
                "onnx" if definition.provider in ("whisper-onnx", "moss-asr-onnx", "haas-onnx")
                else "crisp" if definition.provider == "crisp-asr"
                else "llama" if definition.provider == "llama-asr"
                else "pytorch",
            )
            if resource_id.startswith("haas-ja-"):
                configuration = configuration.model_copy(update={"supportsAutoDetection": False})
            return configuration
        if definition.kind in ("ttsModel", "ocrModel", "detectModel", "inpaintModel"):
            return None
        if definition.provider == "onnx-causal":
            return translation_configuration(languages, "onnx")
        return translation_configuration(
            languages,
            "pytorch"
            if definition.provider in (
                "index-translate-transformers",
                "transformers-causal",
            )
            else "llama",
        )

    def configure(self, resource_id: str, configuration: ModelConfiguration) -> ResourceRecord:
        entry = self.registry.get(resource_id)
        if entry is None:
            raise ResourceActionError("invalidConfiguration", {"reason": "recommendedConfigurationIsFixed"})
        if configuration.slot != entry.slot or configuration.engine != configuration_engine(entry.adapter_id):
            raise ResourceActionError("invalidConfiguration", {"reason": "modelLoaderMismatch"})
        declared_codes = configuration.languages + [code for code in configuration.sourceLanguages if code != "auto"] + configuration.targetLanguages
        if any(normalize(code) not in LANGUAGE_CODES for code in declared_codes):
            raise ResourceActionError("invalidConfiguration", {"reason": "unknownLanguage"})
        if not has_language_selection(configuration):
            raise ResourceActionError("invalidConfiguration", {"reason": "missingLanguages"})
        # Specialized tokenizers cannot accept language codes outside their vocabularies.
        canonical = {normalize(code) for code in (QWEN_LANGUAGES if entry.adapter_id == "qwen3-asr" else ["zh", "en", "yue", "ja", "ko"])}
        if entry.adapter_id in ("qwen3-asr", "sensevoice") and any(normalize(code) not in canonical for code in declared_codes):
            raise ResourceActionError("invalidConfiguration", {"reason": "unsupportedLanguage"})
        if configuration.translationPairs is not None and (not configuration.translationPairs or any(not supports_translation(configuration, pair.source, pair.target) for pair in configuration.translationPairs)):
            raise ResourceActionError("invalidConfiguration", {"reason": "invalidPair"})
        self.registry.put(replace(entry, configuration=configuration))
        record = self.record(resource_id)
        self.emit(ResourceChangedEvent(protocolVersion=1, type="resourceChanged", requestId="configure", resource=record))
        return record

    def register_hub_model(
        self, repo: str, revision: str, adapter_id: str, slot: str, name: str,
        files: tuple[CustomFile, ...], languages: tuple[str, ...],
    ) -> CustomModelEntry:
        """Remember a judged repo as an addressable resource, before anything is downloaded.

        Registering first is what lets the install reuse ``ModelManager.ensure`` unchanged: the
        download is driven by a ``ModelSpec`` built from this entry, and the same spec is what
        ``is_installed`` and ``model_path`` will consult afterwards. Nothing here downloads, so an
        entry that was written and then failed to install is still removable and still listed.
        """
        if adapter_id not in ("qwen3-asr", "sensevoice", "llama.cpp", "llama-asr", "transformers-causal"):
            raise ResourceActionError(
                "invalidConfiguration", {"reason": f"没有可运行的加载器：{adapter_id}"}
            )
        if slot not in ("recognition", "translation"):
            raise ResourceActionError("invalidConfiguration", {"reason": f"未知模型槽位：{slot}"})
        if not files:
            raise ResourceActionError("invalidConfiguration", {"reason": "仓库没有可安装的文件"})
        previous = self.registry.get(f"hub:{repo}")
        same_model = previous is not None and (previous.revision, previous.adapter_id, previous.slot, previous.files) == (revision, adapter_id, slot, files)
        entry = CustomModelEntry(
            repo=repo,
            revision=revision,
            adapter_id=adapter_id,
            slot=slot,  # type: ignore[arg-type]
            name=name,
            files=files,
            languages=languages,
            configuration=previous.configuration if same_model else None,
        )
        return self.registry.put(entry)

    def _spec(self, resource_id: str) -> ModelSpec:
        self._definition(resource_id)
        # read from the module-level constants at call time so tests can swap the catalog spec.
        builtin = {
            **OCR_SPECS,
            **{spec.model_id: spec for spec in (*WHISPER_ALL, *MOSS_ASR_SPECS, *HAAS_SPECS, *TRANSLATEGEMMA_ALL, MOSS_TTS)},
            INPAINT_RESOURCE_ID: LAMA_MANGA,
            **{spec.model_id: spec for spec in COMIC_DETECTOR_SPECS},
            **{spec.model_id: spec for spec in RFDETR_SEG_SPECS},
            LAMA_ONNX_ID: LAMA_ONNX,
            LAMA_MANGA_ONNX_ID: LAMA_MANGA_ONNX,
            ANGLENET_ID: ANGLENET,
            COMIC_FONT_CLASSIFIER_ID: COMIC_FONT_CLASSIFIER,
            COMIC_YUZU_FONT_ID: COMIC_YUZU_FONT,
            OCR_RESOURCE_ID: PP_OCRV5_MOBILE,
            QWEN_RESOURCE_ID: QWEN3_ASR_1_7B_HF,
            QWEN_06B_RESOURCE_ID: QWEN3_ASR_0_6B_HF,
            SENSEVOICE_RESOURCE_ID: SENSEVOICE_SMALL,
            HYMT2_RESOURCE_ID: HYMT2_1_8B_Q4_K_M,
            HYMT2_Q3_RESOURCE_ID: HYMT2_1_8B_Q3_K_M,
            HYMT2_IQ2_RESOURCE_ID: HYMT2_1_8B_IQ2_M,
            HYMT2_7B_RESOURCE_ID: HYMT2_7B_Q4_K_M,
            **{spec.model_id: spec for spec in INDEX_TRANSLATE_SPECS},
            **{spec.model_id: spec for spec in INDEX_TRANSLATE_ADDITIONAL_GGUF_SPECS},
            **{spec.model_id: spec for spec in INDEX_TRANSLATE_OMNI_GGUF_SPECS},
            **{spec.model_id: spec for spec in INDEX_NAILONG_GGUF_SPECS},
            **{spec.model_id: spec for spec in INDEX_NAILONG_PYTORCH_SPECS},
            **{spec.model_id: spec for spec in INDEX_TRANSLATE_TRANSFORMERS_SPECS},
            **{spec.model_id: spec for spec in HYMT3_GGUF_SPECS},
            **{spec.model_id: spec for spec in HYMT3_TRANSFORMERS_SPECS},
            **{spec.model_id: spec for spec in HYMT3_ONNX_SPECS},
            **{spec.model_id: spec for spec in HYMT2_ADDITIONAL_GGUF_SPECS},
            **{spec.model_id: spec for spec in HYMT2_COMMUNITY_GGUF_SPECS},
            **{spec.model_id: spec for spec in HYMT2_TRANSFORMERS_SPECS},
            **{spec.model_id: spec for spec in HYMT3_COMMUNITY_GGUF_SPECS},
            **{spec.model_id: spec for spec in CRISP_ASR_SPECS},
            **{spec.model_id: spec for spec in QWEN3_TTS_SPECS},
            **{spec.model_id: spec for spec in QWEN3_ASR_GGUF_SPECS},
            **{spec.model_id: spec for spec in FUN_ASR_PYTORCH_SPECS},
            **{spec.model_id: spec for spec in VIBEVOICE_ASR_GGUF_SPECS},
            VIBEVOICE_ASR_PYTORCH_ID: VIBEVOICE_ASR_PYTORCH,
            **{spec.model_id: spec for spec in ADDITIONAL_TTS_SPECS},
            **{spec.model_id: spec for spec in PIPER_ONNX_SPECS},
            **{spec.model_id: spec for spec in PIPER_MULTILINGUAL_ONNX_SPECS},
            **{spec.model_id: spec for spec in KOKORO_SPECS},
            MANGA_OCR_PYTORCH_ID: MANGA_OCR_PYTORCH,
            **{spec.model_id: spec for spec in QWEN35_SPECS},
        }.get(resource_id)
        if builtin is not None:
            return builtin
        entry = self.registry.get(resource_id)
        assert entry is not None  # _definition already proved the id resolves
        return entry.spec()

    @staticmethod
    def _error_code(error: Exception) -> str:
        """Install failure → protocol error code.

        A bare ``HTTPError`` catch would report 401/403/404/429 as "网络不可用", which is how a
        mistyped repo name or a gated model ends up being debugged as a network problem; hub.py
        already maps the status codes onto the vocabulary, so reuse it.
        """
        if isinstance(error, ModelDiskSpaceError):
            return error.code
        if isinstance(error, OSError) and error.errno in (errno.ENOSPC, getattr(errno, "EDQUOT", errno.ENOSPC)):
            return "diskSpaceInsufficient"
        if str(error) == "downloadIntegrityFailed" or "Integrity" in type(error).__name__:
            return "integrityCheckFailed"
        hub_error = classify_hub_error(error)
        if hub_error is not None:
            return hub_error.code
        return "installFailed"
