"""Pinned platform Python wheels shared by the features that download them."""

from __future__ import annotations

from contextlib import closing
from dataclasses import dataclass, replace
import json
import platform
from functools import cache
from importlib import import_module, invalidate_caches
from importlib.machinery import PathFinder
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
from tempfile import TemporaryDirectory
from uuid import uuid4

from .models.manager import FileEntry, ModelManager, ResumableParallelDownloader, download_from_sources, http_opener


@dataclass(frozen=True)
class Component:
    name: str
    modules: tuple[str, ...]
    wheels: tuple[tuple[str, int, str], ...]
    probe: str

    @property
    def bytes(self) -> int:
        return sum(size for _, size, _ in self.wheels)


OPENCV = "python-opencv"
PIPER = "piper-onnx"
PIPER_JAPANESE = "piper-japanese"
PIPER_CHINESE = "piper-chinese"
KOKORO_PHONEMES = "kokoro-phonemes"
KOKORO_PYTORCH = "kokoro-pytorch"
QWEN_TTS = "qwen3-tts"
CHINESE_PIPER_MODEL = "tts-piper-onnx-zh-cn-chaowen-medium"
JAPANESE_PIPER_MODEL = "tts-piper-onnx-ja-jp-hi-fi-captain-medium"
_target = sys.platform + ("-arm64" if platform.machine() == "arm64" else "-x64")
_wheels = json.loads(Path(__file__).with_name("component-wheels.json").read_text(encoding="utf-8"))


def _dependencies(*packages: str) -> tuple[tuple[str, int, str], ...]:
    return tuple(tuple(_wheels[name].get("any") or _wheels[name][_target]) for name in packages)


COMPONENTS = {
    KOKORO_PHONEMES: Component("Kokoro phonemizer", ("phonemizer", "espeakng_loader"), _dependencies(
        "phonemizer_fork", "espeakng_loader", "attrs", "babel", "cloudpickle", "csvw", "dlinfo",
        "isodate", "joblib", "jsonschema", "jsonschema_specifications", "language_tags", "pyparsing",
        "python_dateutil", "rdflib", "referencing", "rfc3986", "rpds_py", "segments", "termcolor",
        "tzdata", "uritemplate",
    ), "from nola_translator_engine.synthesis.kokoro import KokoroPhonemizer; "
       "assert KokoroPhonemizer().phonemize('Hello.', british=False)"),
    KOKORO_PYTORCH: Component("Kokoro PyTorch", ("kokoro", "loguru"), _dependencies(
        "kokoro", "loguru", *(("win32_setctime",) if sys.platform == "win32" else ()),
    ), "from importlib.util import find_spec; import loguru; assert find_spec('kokoro')"),
    QWEN_TTS: Component("Qwen3-TTS", ("qwen_tts",), _dependencies("qwen_tts"),
                        "from importlib.metadata import version; assert version('qwen-tts') == '0.1.1'"),
    # Piper g2pW uses BertTokenizer without a Torch runtime.
    PIPER_CHINESE: Component("Piper Chinese", ("transformers", "safetensors"), _dependencies(
        "transformers", "safetensors", "typer", "rich", "markdown_it_py", "mdurl", "pygments", "shellingham",
    ), "from transformers import BertTokenizer"),
    OPENCV: Component("OpenCV", ("cv2",), (
        ("86/8a/69176a64335aed183529207ba8bc3d329c2999d852b4f3818027203f50e6/"
         "opencv_python_headless-4.11.0.86-cp37-abi3-win_amd64.whl", 39402386,
         "6c304df9caa7a6a5710b91709dd4786bf20a74d57672b3c31f7033cc638174ca"),
    ), "import cv2, numpy; assert cv2.resize(numpy.zeros((3, 3), numpy.uint8), (2, 2)).shape == (2, 2)"),
    PIPER: Component("Piper ONNX", ("piper", "g2pw"), (
        ("12/9c/c736d1961cf9ce0655278731b9430df41892ca2ded7b09dabcb340612158/"
         "piper_tts-1.8.0-cp39-abi3-win_amd64.whl", 34119688,
         "5da9bfdb05dfe15da3536859d422e605483ffa6d2b3ec2c5b9593bae6b5aa6a4"),
        ("6c/9b/36aa8e799bc0834acc18f73f11c1740ec17b75b532743a3d83f06f4e6885/"
         "g2pw-0.1.2-py3-none-any.whl", 283632,
         "88e1252efbdc56fe7efef6368266129628926afac2797f87cb5a059ce4b3ff65"),
    ), "from importlib.util import find_spec; assert find_spec('piper') and find_spec('g2pw')"),
    PIPER_JAPANESE: Component("Piper Japanese", ("pyopenjtalk", "sudachipy", "sudachidict_core"), (
        ("e2/96/3e29ad3a1a90de0822c9abc5f68acc98ccfe2c27b62692a1d2e2a762fabb/"
         "pyopenjtalk_plus-0.4.1.post10-cp312-cp312-win_amd64.whl", 25587940,
         "c3c033fae4ef69311885781191bf213662e56f19ec415736e05b26f60a20e5d6"),
        ("3d/6a/9dddc36e33ff7f86e394315a77b90d0f41bfd161e011d77a8397662d53e0/"
         "sudachidict_core-20261015-py3-none-any.whl", 76937301,
         "6d7774b518e64c88a0578975d569590b3dae3b3c834f166486aa611879ee9d98"),
        ("e9/a1/03e40b0eadbdd48ed47aef7aaf27d4703f5cc225750872af1a26de08ec2b/"
         "sudachipy-0.7.0-cp310-abi3-win_amd64.whl", 1515929,
         "8d0429db2d02d408daa7dccd062a6d8c2984a07f8e448b49a3ea694377617658"),
    ), "import pyopenjtalk; from sudachipy import Dictionary; Dictionary().create(); assert pyopenjtalk.g2p('こんにちは')"),
}


if sys.platform in ("darwin", "linux"):
    for _key, _component in COMPONENTS.items():
        COMPONENTS[_key] = replace(_component, wheels=tuple(
            tuple(_wheels[Path(path).name.split("-")[0]][_target]) if path.endswith("win_amd64.whl")
            else (path, size, sha) for path, size, sha in _component.wheels
        ))


def tts_components(resource_id: str, provider: str, phoneme_type: str | None = None) -> tuple[str, ...]:
    if provider == "piper-onnx":
        if resource_id == JAPANESE_PIPER_MODEL or phoneme_type == "japanese":
            return PIPER, PIPER_JAPANESE
        if resource_id == CHINESE_PIPER_MODEL or phoneme_type == "pinyin":
            return PIPER, PIPER_CHINESE
        return (PIPER,)
    if provider == "kokoro-onnx":
        return (KOKORO_PHONEMES,)
    if provider == "kokoro-pytorch":
        return KOKORO_PHONEMES, KOKORO_PYTORCH
    if provider == "qwen3-tts" or resource_id.startswith("tts-qwen3-tts-pytorch-"):
        return (QWEN_TTS,)
    return ()


def _directory(root: Path, component_id: str) -> Path:
    directory = root.resolve() / ".python-components" / component_id
    if directory.parent.is_symlink() or directory.parent.is_junction() or directory.is_symlink() or directory.is_junction():
        raise OSError("Invalid Python component directory")
    return directory


def component_ready(root: Path, component_id: str) -> bool:
    try:
        target = _directory(root, component_id)
    except OSError:
        return False
    modules = COMPONENTS[component_id].modules
    bundled = _bundled_directory(component_id)
    return ((target / ".ready").is_file() and all((target / name).is_dir() for name in modules)
            or bundled is not None
            or all(PathFinder.find_spec(name) is not None for name in modules))


def _bundled_directory(component_id: str) -> Path | None:
    base = os.environ.get("NOLA_BUNDLED_PYTHON_COMPONENTS")
    if base:
        path = Path(base) / component_id
        if (path / ".ready").is_file() and all((path / name).is_dir() for name in COMPONENTS[component_id].modules):
            return path
    return None


def activate_component(component_id: str) -> None:
    root = os.environ.get("NOLA_TRANSLATOR_MODEL_DIR")
    if root:
        target = _directory(Path(root), component_id)
        installed = target if (target / ".ready").is_file() else _bundled_directory(component_id)
        if installed is not None and str(installed) not in sys.path:
            sys.path.append(str(installed))
            invalidate_caches()


@cache
def _import_opencv():
    activate_component(OPENCV)
    try:
        return import_module("cv2")
    except ModuleNotFoundError as exc:
        if exc.name != "cv2":
            raise
        raise ValueError("opencvMissing") from exc


def opencv():
    module = _import_opencv()
    if not Path(module.__file__).is_file():
        raise ValueError("opencvMissing")
    return module


def _lock_path(target: Path) -> Path:
    lock = target.with_suffix(".sqlite3")
    if lock.is_symlink() or lock.is_junction():
        raise OSError("Invalid Python component lock")
    return lock


def cleanup_removed_opencv(root: Path) -> None:
    try:
        target = _directory(root, OPENCV)
    except OSError:
        return
    for path in target.parent.glob(f".{OPENCV}-removed-*"):
        suffix = path.name.removeprefix(f".{OPENCV}-removed-")
        if len(suffix) == 32 and all(char in "0123456789abcdef" for char in suffix):
            if path.is_dir() and not path.is_symlink() and not path.is_junction():
                shutil.rmtree(path, ignore_errors=True)


def remove_opencv(root: Path) -> None:
    target = _directory(root, OPENCV)
    if not target.exists():
        if component_ready(root, OPENCV):
            raise OSError("OpenCV is provided by the base Python environment")
        return
    with closing(sqlite3.connect(_lock_path(target), timeout=0.2)) as connection:
        connection.execute("BEGIN IMMEDIATE")
        if not target.exists():
            return
        retired = target.with_name(f".{OPENCV}-removed-{uuid4().hex}")
        target.rename(retired)
        invalidate_caches()
        # Windows can keep the native library mapped until the backend exits.
        shutil.rmtree(retired, ignore_errors=True)


def stage_component_wheels(root: Path, component_id: str, destination: Path, progress, on_phase,
                           network=None, source: Path | None = None) -> list[Path]:
    component = COMPONENTS[component_id]
    if network is not None:
        network = network.model_copy(update={"proxyForModelDownload": network.proxyForPip})
    downloader = ResumableParallelDownloader(root, http_opener(network))
    completed = 0
    paths = []
    for relative, size, digest in component.wheels:
        entry = FileEntry(relative.rsplit("/", 1)[1], size, digest)
        path = destination / entry.path
        on_phase("download")
        if source is None:
            mirrors = network.pypiDownloadMirrors if network is not None else ()
            urls = [index.rstrip("/").removesuffix("/simple") + "/packages/" + relative
                    for index in mirrors if index.startswith("https://")]
            urls.append("https://files.pythonhosted.org/packages/" + relative)
            download_from_sources(
                urls, path, entry,
                lambda current, _total: progress(completed + current, component.bytes),
                lambda url, target, report: downloader.download(url, target, entry, report),
                lambda: ModelManager._verify_file(path, entry, lambda: progress(completed + size, component.bytes)),
                downloader.opener if network is not None and network.downloadRegionUnknown else None,
            )
        else:
            original = source / entry.path
            if original.is_symlink() or original.is_junction() or original.stat().st_size != size:
                raise OSError(f"Invalid Python component wheel: {entry.path}")
            shutil.copyfile(original, path)
            ModelManager._verify_file(path, entry, lambda: progress(completed + size, component.bytes))
        on_phase("verify")
        completed += size
        paths.append(path)
    return paths


def install_component(root: Path, component_id: str, progress, on_phase, network=None,
                      source: Path | None = None) -> None:
    component = COMPONENTS[component_id]
    target = _directory(root, component_id)
    if component_ready(root, component_id):
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    # Model downloads and direct OCR run in different processes.
    with closing(sqlite3.connect(_lock_path(target), timeout=0.2)) as connection:
        while True:
            progress(0, component.bytes)
            try:
                connection.execute("BEGIN IMMEDIATE")
                break
            except sqlite3.OperationalError as exc:
                if exc.sqlite_errorcode != sqlite3.SQLITE_BUSY:
                    raise
        if component_ready(root, component_id):
            return
        with TemporaryDirectory(prefix=f".{component_id}-", dir=target.parent) as temporary:
            staging = Path(temporary)
            paths = stage_component_wheels(root, component_id, staging, progress, on_phase, network, source)
            on_phase("install")
            site = staging / "site"
            env = {**os.environ, "PIP_CONFIG_FILE": os.devnull, "TEMP": temporary, "TMP": temporary}
            flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
            subprocess.run([sys.executable, "-I", "-B", "-m", "pip", "--isolated", "install", "--disable-pip-version-check",
                            "--no-index", "--no-deps", "--no-compile", "--target", str(site), *map(str, paths)],
                           env=env, creationflags=flags, check=True, capture_output=True, timeout=180)
            subprocess.run([sys.executable, "-I", "-B", "-c",
                            f"import sys; sys.path[:0] = sys.argv[1:]; {component.probe}",
                            str(site), str(Path(__file__).resolve().parent.parent)],
                           env=env, creationflags=flags, check=True, capture_output=True, timeout=60)
            progress(component.bytes, component.bytes)
            (site / ".ready").touch()
            previous = staging / "previous"
            if target.exists():
                target.rename(previous)
            try:
                site.rename(target)
            except OSError:
                if previous.exists():
                    previous.rename(target)
                raise
