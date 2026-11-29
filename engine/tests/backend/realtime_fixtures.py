import os
from pathlib import Path
import struct

TOKEN = "test-control-token"


def auth() -> dict[str, str]:
    return {"Authorization": f"Bearer {TOKEN}"}


def cascade_config(**overrides) -> dict:
    return {
        "pipeline": {"kind": "cascade", "asr_model": "resource:test-asr"},
        "input": {"kind": "microphone", "device_id": "mic-1"},
        "source_language": "auto",
        "target_languages": ["zh"],
        "required_outputs": ["source_text"],
        **overrides,
    }


def frame(handle: int, epoch: int, seq: int, sample_start: int, samples: bytes) -> bytes:
    return struct.pack(
        "<4sBBHIIQQII", b"NOLA", 1, 1, 40, handle, epoch, seq, sample_start,
        len(samples) // 2, len(samples),
    ) + samples


def sensevoice_model_root() -> Path | None:
    configured = os.environ.get("NOLA_TRANSLATOR_MODEL_DIR")
    roots = [Path(__file__).resolve().parents[3] / "models"]
    if configured:
        roots.insert(0, Path(configured))
    return next((root for root in roots if (root / "sensevoice-small-crisp-q8-0").is_dir()), None)
