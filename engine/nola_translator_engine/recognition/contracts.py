"""Recognition results, interfaces and errors shared by all providers."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal, Protocol

import numpy as np
from numpy.typing import NDArray

from ..audio.resample import AudioFrame


@dataclass(frozen=True, slots=True)
class NativeTranslation:
    target_language: str
    text: str | None = None
    state: Literal["pending", "complete", "failed"] = "pending"
    error_code: str | None = None


@dataclass(frozen=True, slots=True)
class RecognitionUpdate:
    segment_id: str
    revision: int
    started_at_ms: float
    ended_at_ms: float | None
    source_text: str
    language: str | None
    is_final: bool
    native_translation: NativeTranslation | None = None
    # The observed boundary's Unix clock, separate from the audio timeline.
    boundary_at_ms: float | None = None


class ModelUnavailable(RuntimeError):
    """Recognition model unavailable: directory missing or weights failed to load;
    runtime.py maps this to modelUnavailable.
    """


class CloudRecognitionError(ModelUnavailable):
    """Only a fixed reason crosses the engine boundary; vendor messages can echo secrets."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


class Recognizer(Protocol):
    async def accept(self, frame: AudioFrame) -> list[RecognitionUpdate]: ...
    async def flush(self, ended_at_ms: float) -> list[RecognitionUpdate]: ...
    async def close(self) -> None: ...


class Transcriber(Protocol):
    """The minimal model interface the streaming scheduler depends on."""

    @property
    def loaded(self) -> bool: ...

    def transcribe(
        self,
        samples: NDArray[np.float32],
        *,
        prefix: str | None = None,
        language: str | None = None,
    ) -> tuple[str, str | None]: ...
