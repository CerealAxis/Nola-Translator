"""Compute inventory and per-task placement. No model weights are loaded by probing."""
from __future__ import annotations

from dataclasses import asdict, dataclass, replace
import ctypes
import os
from pathlib import Path
import re
import subprocess
import sys
import traceback
from typing import Literal

from pydantic import BaseModel, Field

LLAMA_EXECUTABLE = "llama-server.exe" if os.name == "nt" else "llama-server"


class TranslationLimits(BaseModel):
    contextSize: int | None = Field(default=None, gt=0)
    maxOutputTokens: int | None = Field(default=None, gt=0)


class ComputeOptions(BaseModel):
    recognitionEngine: Literal["pytorch", "llama", "crisp", "onnx"] = "pytorch"
    translationEngine: Literal["auto", "pytorch", "llama", "crisp", "onnx"] = "auto"
    recognitionDevice: str = Field(default="auto", min_length=1, max_length=512)
    translationDevice: str = Field(default="auto", min_length=1, max_length=512)
    allowCpuFallback: bool = True
    precision: Literal["auto", "fp32", "fp16", "bf16"] = "auto"
    quantization: Literal["auto", "none", "nf4", "8bit"] = "auto"
    reservedVramMb: int = Field(default=1024, ge=256, le=65536)
    cpuThreads: int = Field(default=0, ge=0, le=256)
    gpuLayers: int = Field(default=-1, ge=-1, le=1000)
    contextSize: int = Field(default=8192, gt=0)
    translationLimits: dict[Literal["llama", "pytorch", "onnx", "crisp"], TranslationLimits] = Field(default_factory=dict)
    flashAttention: Literal["auto", "on", "off"] = "auto"

    def translation_limits(self, engine: str) -> tuple[int, int | None]:
        limits = self.translationLimits.get(engine) or TranslationLimits()
        context = limits.contextSize or self.contextSize
        return context, limits.maxOutputTokens


@dataclass(frozen=True)
class ComputeDevice:
    id: str
    name: str
    backend: str
    torchDevice: str | None = None
    llamaDevice: str | None = None
    totalMemoryMb: float = 0
    freeMemoryMb: float = 0
    integrated: bool = False
    stableId: bool = True
    recognition: bool = False
    translation: bool = False
    reason: str = ""
    score: float = 0
    llamaDeviceNative: str | None = None


def cpu_threads(requested: int = 0) -> int:
    available = os.cpu_count() or 2
    return max(1, min(requested or max(1, available // 2), available))


def _system_memory_mb() -> tuple[float, float]:
    if os.name == "nt":
        class MemoryStatus(ctypes.Structure):
            _fields_ = [
                ("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
            ]
        status = MemoryStatus()
        status.dwLength = ctypes.sizeof(status)
        if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
            return status.ullTotalPhys / 2**20, status.ullAvailPhys / 2**20
    if sys.platform == "darwin":
        try:
            import psutil
            memory = psutil.virtual_memory()
            return memory.total / 2**20, memory.available / 2**20
        except (ImportError, OSError):
            return 0, 0
    try:
        page_size = os.sysconf("SC_PAGE_SIZE")
        total_pages = os.sysconf("SC_PHYS_PAGES")
        available_pages = os.sysconf("SC_AVPHYS_PAGES")
        return page_size * total_pages / 2**20, page_size * available_pages / 2**20
    except (AttributeError, OSError, ValueError):
        return 0, 0


def _cpu_device() -> ComputeDevice:
    total, free = _system_memory_mb()
    return ComputeDevice(
        "cpu", "CPU", "cpu", "cpu", totalMemoryMb=total, freeMemoryMb=free,
        recognition=True, translation=True,
    )


def default_torch_device() -> str:
    devices, _, _ = probe_devices(None)
    selected = max((d for d in devices if d.recognition and d.torchDevice), key=lambda d: d.score)
    return selected.torchDevice or "cpu"


def probe_devices(llama_dir: Path | None) -> tuple[list[ComputeDevice], list[str], str]:
    devices = [_cpu_device()]
    notes: list[str] = []
    version = "unavailable"
    try:
        import torch
        version = str(torch.__version__)
        if torch.cuda.is_available():
            for index in range(torch.cuda.device_count()):
                props = torch.cuda.get_device_properties(index)
                free, reported_total = torch.cuda.mem_get_info(index)
                total = getattr(props, "total_memory", 0) or reported_total
                uuid = str(getattr(props, "uuid", "") or "")
                backend = "rocm" if torch.version.hip else "cuda"
                enabled = backend == "cuda" or sys.platform == "linux" or backend in os.environ.get("NOLA_TRANSLATOR_COMPUTE_BACKENDS", "").split(",")
                devices.append(ComputeDevice(
                    id=f"{backend}:{uuid}" if uuid else f"{backend}:{props.name}:{index}",
                    name=props.name, backend=backend, torchDevice=f"cuda:{index}",
                    totalMemoryMb=total / 2**20, freeMemoryMb=free / 2**20,
                    stableId=bool(uuid), recognition=enabled, translation=enabled,
                    reason="" if enabled else "This runtime package does not declare model support for this backend",
                    score=float(getattr(props, "multi_processor_count", 1)) * 10 + props.major * 100,
                ))
        if sys.platform == "darwin" and torch.backends.mps.is_available():
            if (torch.tensor([2], device="mps") * 2).item() != 4:
                raise RuntimeError("MPS calculation failed")
            budget = getattr(torch.mps, "recommended_max_memory", lambda: 0)()
            allocated = getattr(torch.mps, "driver_allocated_memory", lambda: 0)()
            devices.append(ComputeDevice(
                id="mps", name="Apple MPS", backend="mps", torchDevice="mps",
                totalMemoryMb=budget / 2**20, freeMemoryMb=max(0, budget - allocated) / 2**20,
                integrated=True, recognition=True, translation=True, score=100,
            ))
        if hasattr(torch, "xpu") and torch.xpu.is_available():
            enabled = True
            for index in range(torch.xpu.device_count()):
                props = torch.xpu.get_device_properties(index)
                uuid = str(getattr(props, "uuid", "") or "")
                total = getattr(props, "total_memory", 0)
                # Shared memory is deliberately excluded from placement capacity.
                integrated = bool(getattr(props, "is_integrated", False))
                free = 0 if integrated else getattr(torch.xpu, "mem_get_info", lambda _index: (total, total))(index)[0]
                devices.append(ComputeDevice(
                    id=f"xpu:{uuid}" if uuid else f"xpu:{props.name}:{index}", name=props.name,
                    backend="xpu", torchDevice=f"xpu:{index}", totalMemoryMb=total / 2**20,
                    freeMemoryMb=free / 2**20, integrated=integrated, stableId=bool(uuid),
                    recognition=enabled, translation=enabled,
                    reason="" if enabled else "This runtime package does not declare Intel model support", score=100,
                ))
        try:
            import torch_directml
        except ImportError:
            torch_directml = None
        if torch_directml is not None:
            for index in range(torch_directml.device_count()):
                devices.append(ComputeDevice(
                    id=f"directml:{index}:{torch_directml.device_name(index)}", name=torch_directml.device_name(index),
                    backend="directml", torchDevice=str(torch_directml.device(index)),
                    stableId=False, recognition=True, translation=True, score=100,
                ))
    except Exception as error:
        notes.append(f"PyTorch device probe failed: {type(error).__name__}: {str(error)[:256]}")
    if llama_dir and (llama_dir / LLAMA_EXECUTABLE).is_file():
        try:
            result = subprocess.run(
                [str(llama_dir / LLAMA_EXECUTABLE), "--list-devices"],
                capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=15,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            if result.returncode:
                notes.append(f"llama.cpp device probe exited ({result.returncode}): {result.stderr[-256:].strip()}")
            matches = [match for line in (result.stdout + result.stderr).splitlines()
                       if (match := re.match(r"\s*((?:CUDA|Vulkan|SYCL|HIP|ROCm|OpenVINO|MTL|Metal)\d+):\s*(.*?)\s*\((\d+)\s*MiB,\s*(\d+)\s*MiB free\)", line, re.IGNORECASE))]
            for match in matches:
                identifier, name, total, free = match.groups()
                native = re.search(r"GGML_OPENVINO_DEVICE=([A-Za-z0-9_.]+)", name)
                native_name = native.group(1) if native else None
                if native:
                    name = name.split(" - ", 1)[-1]
                # CUDA enumeration in both children inherits the same visibility environment.
                index = int(re.search(r"\d+$", identifier).group())
                existing = next((i for i, d in enumerate(devices)
                                 if d.torchDevice == f"cuda:{index}" and d.backend == "cuda"
                                 and d.name == name), None) if identifier.startswith("CUDA") else None
                if identifier.startswith("Vulkan"):
                    same_name = [i for i, d in enumerate(devices) if d.torchDevice and d.id != "cpu" and d.name == name]
                    # A unique name can map Vulkan and CUDA to one physical card. Identical card
                    # names are ambiguous across APIs; do not invent a matching enumeration order.
                    if len(same_name) == 1 and sum(m.group(2) == name for m in matches) == 1:
                        existing = same_name[0]
                if existing is not None:
                    devices[existing] = replace(devices[existing], llamaDevice=identifier, translation=True)
                else:
                    # llama's backend index is not a stable physical ID; preserve it as a named choice,
                    # and refuse the choice if the name/index no longer exists on the next probe.
                    backend = re.sub(r"\d+$", "", identifier).lower()
                    devices.append(ComputeDevice(
                        id=f"llama:{identifier}:{name}", name=name, backend={"hip": "rocm", "mtl": "metal"}.get(backend, backend),
                        integrated=backend in ("mtl", "metal"),
                        llamaDevice=identifier, llamaDeviceNative=native_name, totalMemoryMb=float(total), freeMemoryMb=float(free),
                        stableId=False, recognition=True, translation=True, score=100,
                        reason="Used by llama.cpp for compatible speech recognition or translation GGUF models",
                    ))
        except Exception as error:
            notes.append(f"llama.cpp device probe failed: {type(error).__name__}: {str(error)[:256]}")
    else:
        notes.append("llama.cpp runtime package not found")
    return devices[:64], notes[:32], version[:64]


def model_memory_mb(path: Path, adapter: str, options: ComputeOptions) -> float:
    """Conservative planning estimate, not an allocation guarantee or a benchmark."""
    files = _model_weight_files(path)
    weight_mb = sum(p.stat().st_size for p in files
                    if p.is_file() and (p.suffix in (".gguf", ".safetensors", ".bin", ".pt", ".nemo", ".onnx")
                                        or p.name.endswith((".onnx.data", ".onnx_data", ".fp32.data", "_shared.data"))
                                        or ".onnx_data_" in p.name)) / 2**20
    if adapter in ("piper-onnx", "kokoro-onnx", "whisper-onnx", "moss-asr-onnx", "haas-onnx", "moss-tts-onnx", "onnx-causal", "onnx-seq2seq"):
        return max(128, weight_mb * 1.25) + 256
    factor = 1.0
    if adapter == "qwen3-asr" and options.quantization in ("auto", "nf4"):
        factor = 0.5
    elif adapter == "qwen3-asr" and options.quantization == "8bit":
        factor = 0.75
    elif adapter == "haas-pytorch":
        factor = 2.0
    elif options.precision == "fp32" and adapter not in ("llama.cpp", "llama-asr", "crisp-asr", "crisp-tts", "crisp-mt", "piper-onnx", "kokoro-onnx", "whisper-onnx", "moss-asr-onnx", "haas-onnx", "moss-tts-onnx", "onnx-causal", "onnx-seq2seq"):
        factor = 2.0
    model_name = path.name.casefold()
    if adapter not in ("llama.cpp", "llama-asr", "crisp-asr", "crisp-tts", "crisp-mt", "piper-onnx", "kokoro-onnx", "whisper-onnx", "moss-asr-onnx", "haas-onnx", "moss-tts-onnx", "onnx-causal", "onnx-seq2seq"):
        if "-fp4" in model_name or model_name.endswith("fp4"):
            factor = max(factor, 4.0)
        elif "-fp8" in model_name or model_name.endswith("fp8"):
            factor = max(factor, 2.0)
    return max(256, weight_mb * factor) + (512 + options.contextSize / 4 if adapter in ("llama.cpp", "llama-asr") else 1024)


_GGUF_SHARD = re.compile(
    r"^(?P<stem>.+)-(?P<index>\d{5})-of-(?P<count>\d{5})\.gguf$",
    re.IGNORECASE,
)


def _model_weight_files(path: Path):
    """Return every weight represented by a directory or one split-GGUF shard."""
    if not path.is_file():
        return path.rglob("*")
    match = _GGUF_SHARD.fullmatch(path.name)
    if match is None:
        return [path]
    count = int(match.group("count"))
    siblings = [
        path.with_name(
            f"{match.group('stem')}-{index:05d}-of-{count:05d}.gguf"
        )
        for index in range(1, count + 1)
    ]
    return siblings if all(sibling.is_file() for sibling in siblings) else [path]


def choose_devices(devices: list[ComputeDevice], options: ComputeOptions,
                   recognition_mb: float, translation_mb: float, translation_adapter: str | None,
                   recognition_adapter: str | None = None,
                   ) -> tuple[ComputeDevice, ComputeDevice, list[str]]:
    by_id = {d.id: d for d in devices}
    reasons: list[str] = []

    def candidates(choice: str, task: str) -> list[ComputeDevice]:
        def supports(d: ComputeDevice) -> bool:
            if task == "recognition":
                if recognition_adapter == "crisp-cuda":
                    return d.id == "cpu" or d.backend == "cuda"
                return d.id == "cpu" if recognition_adapter in ("crisp-asr", "piper-onnx", "kokoro-onnx", "whisper-onnx", "moss-asr-onnx", "haas-onnx", "moss-tts-onnx") else d.id == "cpu" or (d.llamaDevice is not None if recognition_adapter == "llama-asr" else d.recognition and d.torchDevice is not None)
            if translation_adapter in ("crisp-mt", "crisp-mt-cpu"):
                return d.id == "cpu"
            if translation_adapter in ("onnx-causal", "onnx-seq2seq"):
                return d.id == "cpu" or (
                    d.translation
                    and d.backend in ("cuda", "directml", "openvino", "qnn", "webgpu", "coreml", "mps", "metal")
                )
            if translation_adapter == "crisp-mt-cuda":
                return d.id == "cpu" or (
                    d.backend == "cuda" and d.translation and d.torchDevice is not None
                )
            return d.id == "cpu" or (d.translation and
                (d.llamaDevice is not None if translation_adapter == "llama.cpp" else d.torchDevice is not None))
        if choice != "auto":
            found = by_id.get(choice)
            if found and supports(found):
                return [found]
            reasons.append(f"{task} 优先设备不可用，改为自动分配")
            return [d for d in devices if supports(d)]
        return [d for d in devices if supports(d)]

    recognition = candidates(options.recognitionDevice, "recognition")
    if recognition_adapter == "llama-asr" and options.gpuLayers == 0:
        recognition = [by_id["cpu"]]
    translation = candidates(options.translationDevice, "translation") if translation_adapter else [by_id["cpu"]]
    if translation_adapter == "llama.cpp" and options.gpuLayers == 0:
        translation = [by_id["cpu"]]
        reasons.append("翻译 GPU 卸载层数为 0，使用 CPU")
    plans = []
    for a in recognition:
        for b in translation:
            ambiguous_shared = a.id != b.id and a.id != "cpu" and b.id != "cpu" and a.name == b.name and a.backend != b.backend
            if ambiguous_shared:
                # Treat an unidentifiable cross-backend pair conservatively as sharing memory.
                if any(d.totalMemoryMb > 0 and not d.integrated and d.totalMemoryMb < recognition_mb + translation_mb + options.reservedVramMb for d in (a, b)):
                    continue
            budgets: dict[str, float] = {}
            if a.id != "cpu": budgets[a.id] = recognition_mb
            if b.id != "cpu": budgets[b.id] = budgets.get(b.id, 0) + translation_mb
            # DirectML/OpenVINO/SYCL can report no memory budget. Actual allocation at model load decides availability.
            if any(by_id[k].totalMemoryMb > 0 and not by_id[k].integrated and by_id[k].totalMemoryMb < need + options.reservedVramMb for k, need in budgets.items()):
                continue
            # Preference only: prioritize ASR headroom and usable discrete GPUs. The score is
            # an inventory heuristic; a second very weak GPU is not required to be used.
            score = (10000 if a.id != "cpu" else 0) + (5000 if b.id != "cpu" else 0)
            score += a.score * 2 + b.score
            if (a.id == b.id or ambiguous_shared) and a.id != "cpu": score -= min(a.score, b.score) * 0.5
            plans.append((score, a, b))
    if not plans:
        if options.recognitionDevice not in ("auto", "cpu") or options.translationDevice not in ("auto", "cpu"):
            retry = options.model_copy(update={
                "recognitionDevice": "auto" if options.recognitionDevice != "cpu" else "cpu",
                "translationDevice": "auto" if options.translationDevice != "cpu" else "cpu",
            })
            chosen_recognition, chosen_translation, retry_reasons = choose_devices(
                devices, retry, recognition_mb, translation_mb, translation_adapter, recognition_adapter)
            return chosen_recognition, chosen_translation, reasons + ["优先设备显存不足，改为自动分配"] + retry_reasons
        if options.allowCpuFallback:
            reasons.append("所选组合的显存总容量不足，回退 CPU")
            return by_id["cpu"], by_id["cpu"], reasons
        raise ValueError("所选设备的显存总容量不足，请调整显存预留、模型或设备")
    _, a, b = max(plans, key=lambda p: p[0])
    return a, b, reasons


def resolve_dtype(device: str, precision: str):
    import torch
    if device == "cpu":
        if precision in ("fp16", "bf16"):
            raise ValueError("当前 CPU 基线使用 FP32，请将计算精度设为自动或 FP32")
        return torch.float32
    if device.startswith("privateuseone"):
        if precision in ("fp16", "bf16"):
            raise ValueError("DirectML 模型当前使用 FP32，请选择自动或 FP32")
        return torch.float32
    bf16 = False
    if device.startswith("cuda"):
        with torch.cuda.device(device):
            # Older selectable Torch versions do not expose including_emulation.
            bf16 = torch.cuda.is_bf16_supported()
    elif device.startswith("xpu"):
        bf16 = getattr(torch.xpu, "is_bf16_supported", lambda: False)()
    if precision == "bf16" and not bf16:
        raise ValueError("所选显卡不支持当前模型要求的 BF16 计算")
    return {"fp32": torch.float32, "fp16": torch.float16, "bf16": torch.bfloat16}.get(
        precision, torch.bfloat16 if bf16 else torch.float16)


def resource_failure(error: BaseException) -> bool:
    """Only resource/device failures qualify for a CPU retry; corrupt checkpoints do not."""
    current: BaseException | None = error
    seen: set[int] = set()
    while current and id(current) not in seen:
        seen.add(id(current))
        detail = str(current).lower()
        if any(word in detail for word in ("out of memory", "cuda driver", "cuda-capable device", "device has been lost",
                                          "mps backend out of memory", "not implemented for the mps device",
                                          "hip error", "mps device not found",
                                          "no kernel image is available", "invalid device function")):
            return True
        current = current.__cause__
    return False


def release_failed_load(error: BaseException) -> None:
    """Drop checkpoint tensors kept alive by loader traceback frames before a retry."""
    current: BaseException | None = error
    seen: set[int] = set()
    while current and id(current) not in seen:
        seen.add(id(current))
        if current.__traceback__:
            traceback.clear_frames(current.__traceback__)
        current = current.__cause__ or current.__context__


def release_device_cache(device: str | None) -> None:
    if not device or not device.startswith(("cuda", "xpu", "mps")):
        return
    try:
        import torch

        if device and device.startswith("cuda") and torch.cuda.is_available():
            with torch.cuda.device(device): torch.cuda.empty_cache()
        elif device and device.startswith("xpu") and torch.xpu.is_available():
            with torch.xpu.device(device): torch.xpu.empty_cache()
        elif device.startswith("mps") and torch.backends.mps.is_available():
            torch.mps.empty_cache()
    except (ImportError, RuntimeError):
        # A lost device must not prevent cleanup or the configured CPU recovery.
        pass
