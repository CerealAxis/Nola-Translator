"""Shared contracts for audio endpoint discovery and capture."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal


DeviceKind = Literal["systemOutput", "microphone"]


@dataclass(frozen=True, slots=True)
class AudioDeviceRecord:
    device_id: str
    backend_index: int
    name: str
    kind: DeviceKind
    is_default: bool
    sample_rate: int
    channels: int
    endpoint: str = ""


class AudioDeviceUnavailableError(RuntimeError):
    """The user's selected device doesn't exist right now."""
