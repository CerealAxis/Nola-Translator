"""Band-limited resampling of mono or interleaved floating-point PCM."""

from __future__ import annotations

import ctypes
from functools import lru_cache
from math import gcd
from pathlib import Path
import sys

import numpy as np
from numpy.typing import NDArray


@lru_cache(maxsize=1)
def _native_filter():
    name = {"win32": "nola_resample.dll", "darwin": "libnola_resample.dylib"}.get(
        sys.platform, "libnola_resample.so"
    )
    module = Path(__file__).resolve()
    library = module.with_name(name)
    # Tauri dev imports the source tree before the private interpreter's site-packages.
    if not library.is_file() and module.parents[2].name == "engine":
        crate = module.parents[3] / "native/audio-resample"
        if (crate / "Cargo.toml").is_file():
            library = crate / "target/release" / name
    if not library.is_file():
        return None
    apply = ctypes.CDLL(str(library)).nola_resample_f32
    matrix = np.ctypeslib.ndpointer(dtype=np.float32, ndim=2, flags="C_CONTIGUOUS,ALIGNED")
    size = ctypes.c_size_t
    apply.argtypes = [matrix, size, size, matrix, size, size, size, matrix, size]
    apply.restype = ctypes.c_bool
    return apply


@lru_cache(maxsize=8)
def _filters(up: int, down: int) -> NDArray[np.float32]:
    # Preserve the previous Kaiser-windowed sinc response and zero group delay.
    scale = max(up, down)
    half = 10 * scale
    kernel = np.sinc(np.arange(-half, half + 1) / scale) * np.kaiser(2 * half + 1, 5.0)
    weights = (kernel / kernel.sum()).astype(np.float32) * np.float32(up)
    # Each row is one fractional offset, ordered from oldest to newest input.
    left = -half % up
    padded = np.pad(weights, (left, left + up - 1))
    return np.ascontiguousarray(padded.reshape(-1, up)[::-1].T)


def resample_pcm(
    samples: np.ndarray, source_rate: int, target_rate: int, *, linear_edges: bool = False
) -> NDArray[np.float32]:
    """Resample along the frame axis, retaining the input's channel layout."""
    if source_rate <= 0 or target_rate <= 0:
        raise ValueError("Sample rates must be positive")
    audio = np.asarray(samples, dtype=np.float32)
    if audio.ndim not in (1, 2):
        raise ValueError("PCM must have one frame axis and an optional channel axis")
    if source_rate == target_rate or not audio.size:
        return audio

    divisor = gcd(source_rate, target_rate)
    up, down = target_rate // divisor, source_rate // divisor
    # Limit filter allocation for malformed sample rates in imported audio.
    if max(up, down) > 384_000 or max(up, down) > 128 * min(up, down):
        raise ValueError("Unsupported audio sample rate ratio")
    filters = _filters(up, down)
    taps = filters.shape[1]
    radius = taps // 2
    channels = 1 if audio.ndim == 1 else audio.shape[1]
    padded = np.zeros((len(audio) + 2 * radius, channels), dtype=np.float32)
    data = audio.reshape(-1, channels)
    padded[radius:-radius] = data
    if linear_edges and len(data) > 1:
        slope = (data[-1] - data[0]) / (len(data) - 1)
        steps = np.arange(1, radius + 1, dtype=np.float32)[:, None]
        padded[:radius] = data[0] - steps[::-1] * slope
        padded[-radius:] = data[-1] + steps * slope

    frames = (len(audio) * up + down - 1) // down
    output = np.empty((frames, channels), dtype=np.float32)
    apply = _native_filter()
    if apply is not None:
        if not apply(padded, len(padded), channels, filters, up, down, taps, output, frames):
            raise ValueError("Invalid resampling buffer dimensions")
    else:
        # Source checkouts can run without a Rust build. Bound scratch space on long recordings.
        windows = np.lib.stride_tricks.sliding_window_view(padded, taps, axis=0)
        block = max(1, 262_144 // (taps * (channels + 1)))
        for start in range(0, frames, block):
            end = min(start + block, frames)
            offsets, phases = np.divmod(np.arange(start, end, dtype=np.int64) * down, up)
            np.einsum("ijt,it->ij", windows[offsets], filters[phases], out=output[start:end])
    return output[:, 0] if audio.ndim == 1 else output
