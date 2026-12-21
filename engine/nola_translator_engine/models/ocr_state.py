"""OCR progress files shared by the runtime and model inventory."""

import json
import os
from pathlib import Path

from .ocr_catalog import OCR_RESOURCE_ID

STATE_FILE = ".screen-ocr-state.json"


def ocr_state_path(model_root: Path, resource_id: str) -> Path:
    state_file = STATE_FILE if resource_id == OCR_RESOURCE_ID else f".screen-ocr-{resource_id}-state.json"
    return model_root / state_file


def _process_running(pid: int) -> bool:
    if pid <= 0:
        return False
    if os.name != "nt":
        os.kill(pid, 0)
        return True
    # os.kill(pid, 0) generates a console event on Windows; query the process instead.
    import ctypes
    from ctypes import wintypes

    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    handle = kernel.OpenProcess(0x1000, False, pid)
    if not handle:
        return False
    try:
        code = wintypes.DWORD()
        return bool(kernel.GetExitCodeProcess(handle, ctypes.byref(code))) and code.value == 259
    finally:
        kernel.CloseHandle(handle)


def read_ocr_state(model_root: Path, resource_id: str = OCR_RESOURCE_ID) -> dict:
    try:
        state = json.loads(ocr_state_path(model_root, resource_id).read_text(encoding="utf-8"))
        if not isinstance(state, dict):
            return {}
        pid = int(state.pop("pid"))
        if pid != os.getpid() and not _process_running(pid):
            return {}
        return state
    except (OSError, ValueError, KeyError, TypeError):
        return {}
