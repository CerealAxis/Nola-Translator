"""Build the relocatable CPython base without optional inference components.

Run with the Python 3.12 base build venv; runtime installation never needs system Python or pip.
"""
from __future__ import annotations

import hashlib
import csv
import importlib.metadata
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time
import uuid


def flatten_license_paths(site_packages: Path) -> None:
    """Keep vendor notices while avoiding legacy installer path limits."""
    for metadata in site_packages.glob("*.dist-info"):
        licenses = metadata / "licenses"
        if not licenses.is_dir():
            continue
        replacements = {}
        index = {}
        for source in sorted(licenses.rglob("*")):
            if not source.is_file() or source.parent == licenses:
                continue
            original = source.relative_to(licenses).as_posix()
            filename = hashlib.sha256(original.encode()).hexdigest() + ".txt"
            target = licenses / filename
            if target.exists():
                raise RuntimeError(f"License destination collision: {target}")
            old_record_path = source.relative_to(site_packages).as_posix()
            source.rename(target)
            replacements[old_record_path] = target.relative_to(site_packages).as_posix()
            index[filename] = original
        if not index:
            continue
        for directory in sorted(licenses.rglob("*"), key=lambda p: len(p.parts), reverse=True):
            if directory.is_dir():
                directory.rmdir()
        (licenses / "original-paths.json").write_text(
            json.dumps(index, indent=2, ensure_ascii=False), encoding="utf-8")
        record = metadata / "RECORD"
        if record.is_file():
            with record.open(newline="", encoding="utf-8") as stream:
                rows = list(csv.reader(stream))
            for row in rows:
                if row and row[0] in replacements:
                    row[0] = replacements[row[0]]
            rows.append([(licenses / "original-paths.json").relative_to(site_packages).as_posix(), "", ""])
            with record.open("w", newline="", encoding="utf-8") as stream:
                csv.writer(stream).writerows(rows)


def prepare_unix(root: Path, staging: Path) -> tuple[Path, Path, str]:
    import platform
    import tarfile
    from tempfile import TemporaryDirectory

    arch = {"arm64": "arm64", "x86_64": "x64"}[platform.machine()]
    target = f"{sys.platform}-{arch}"
    release = json.loads((root / "scripts/python-standalone.json").read_text())[target]
    with TemporaryDirectory(dir=staging.parent) as temporary:
        archive = Path(temporary) / "python.tar.gz"
        subprocess.run(["curl", "-fLsS", "--retry", "2", "-o", str(archive), release["url"]], check=True)
        if hashlib.sha256(archive.read_bytes()).hexdigest() != release["sha256"]:
            raise RuntimeError("Python standalone digest mismatch")
        with tarfile.open(archive) as bundle:
            bundle.extractall(temporary, filter="data")
        (Path(temporary) / "python").rename(staging)
    python = staging / "bin/python3"
    install = [str(python), "-I", "-m", "pip", "--isolated", "install",
               "--disable-pip-version-check", "--no-compile", "--only-binary=:all:"]
    subprocess.run([*install, "-r", str(root / "engine/requirements-base.txt")], check=True)
    return python, staging / "lib/python3.12/site-packages", "cp312-" + target


def main() -> None:
    if sys.platform == "win32" and sys.version_info[:2] != (3, 12):
        raise RuntimeError("The release runtime requires Windows x64 CPython 3.12")
    import struct
    if struct.calcsize("P") != 8:
        raise RuntimeError("Build from an x64 environment")
    root = Path(__file__).resolve().parents[1]
    output = (root / os.environ.get("NOLA_PACKAGE_ENGINE_OUTPUT", "artifacts/tauri-base/engine/dist")).resolve()
    output.mkdir(parents=True, exist_ok=True)
    destination = output / "NolaPythonEngine"
    staging = output / f"python-staging-{uuid.uuid4()}"
    backup = output / f"python-backup-{uuid.uuid4()}"
    # Restrict staging and backup cleanup to the selected build tree.
    def remove_owned(path: Path) -> None:
        if path.resolve().parent != output:
            raise RuntimeError("Runtime cleanup path is outside engine/dist")
        if path.exists():
            shutil.rmtree(path)

    base = Path(sys.base_prefix)
    dependencies = Path(sys.prefix) / "Lib" / "site-packages"
    moved_old = False
    smoke_env = None
    try:
        if sys.platform == "win32":
            staging.mkdir()
            for pattern in ("python*.exe", "python*.dll", "vcruntime*.dll", "LICENSE*"):
                for source in base.glob(pattern):
                    if source.is_file():
                        shutil.copy2(source, staging / source.name)
            if not (staging / "python.exe").exists() or not (staging / "python312.dll").exists():
                raise RuntimeError("The base Python installation is incomplete")
            shutil.copytree(base / "DLLs", staging / "DLLs", ignore=shutil.ignore_patterns("__pycache__"))
            for pattern in ("ffi-*.dll", "libssl-*.dll", "libcrypto-*.dll", "libexpat*.dll",
                            "sqlite3.dll", "libbz2.dll", "liblzma.dll", "zlib.dll"):
                for source in (base / "Library" / "bin").glob(pattern):
                    shutil.copy2(source, staging / source.name)
            shutil.copytree(base / "Lib", staging / "Lib",
                            ignore=shutil.ignore_patterns("site-packages", "__pycache__", "test", "tests"))
            site_packages = staging / "Lib" / "site-packages"
            shutil.copytree(dependencies, site_packages,
                            ignore=shutil.ignore_patterns("__pycache__", "__editable__*", "torch", "torchgen", "functorch",
                                                         "torch-*.dist-info", "torch_directml*", "xformers*", "torchaudio*", "torchvision*",
                                                         "crispasr*", "onnxruntime*", "cv2", "opencv_python*",
                                                         "piper", "piper_tts*.dist-info", "g2pw*",
                                                         "pyopenjtalk*", "sudachipy*", "sudachidict_core*"))
            flatten_license_paths(site_packages)
            python, abi = staging / "python.exe", "cp312-win_amd64"
        else:
            python, site_packages, abi = prepare_unix(root, staging)
        for package, subdirectory in (("numpy", "tests"), ("onnx", "test")):
            for tests in list((site_packages / package).rglob(subdirectory)):
                if tests.is_dir() and not tests.is_symlink():
                    shutil.rmtree(tests)
        engine = site_packages / "nola_translator_engine"
        if engine.exists():
            shutil.rmtree(engine)  # Inside the new, uniquely named staging tree.
        shutil.copytree(root / "engine" / "nola_translator_engine", engine,
                        ignore=shutil.ignore_patterns("__pycache__"))
        resampler = root / "native/audio-resample/target/release" / {
            "win32": "nola_resample.dll", "darwin": "libnola_resample.dylib", "linux": "libnola_resample.so",
        }[sys.platform]
        if resampler.is_file():
            shutil.copy2(resampler, engine / "audio")
        if sys.platform == "win32":
            system = Path(os.environ["SystemRoot"]) / "System32"
            smoke_env = os.environ | {"PATH": os.pathsep.join((str(system), str(system.parent)))}
            for name in ("concrt140.dll", "msvcp140.dll", "msvcp140_1.dll", "msvcp140_2.dll",
                         "msvcp140_atomic_wait.dll", "msvcp140_codecvt_ids.dll", "vcruntime140.dll",
                         "vcruntime140_1.dll", "vcruntime140_threads.dll", "vcomp140.dll"):
                source = system / name
                if source.exists():
                    shutil.copy2(source, staging / name)
            # CPU/DirectML Torch 2.3.1 links to VCOMP140; a developer's system DLL can mask a broken release.
            # Source: official torch-2.3.1+cpu Windows wheel's torch_cpu.dll import table.
            required_vc = ("msvcp140.dll", "vcruntime140.dll", "vcruntime140_1.dll", "vcomp140.dll")
            missing_vc = [name for name in required_vc if not (staging / name).is_file()]
            if missing_vc:
                raise RuntimeError(f"Microsoft VC++ x64 runtime is incomplete: {', '.join(missing_vc)}")
        if sys.platform == "darwin":
            import platform
            subprocess.run(["xcrun", "swiftc", "-parse-as-library", "-O", "-target",
                            platform.machine() + "-apple-macos13.0", str(engine / "audio/MacCapture.swift"),
                            "-o", str(engine / "audio/nola-mac-capture")], check=True)
        speaker_resources = engine / "recognition"
        speaker_manifest = json.loads((speaker_resources / "speaker_campplus.json").read_text(encoding="utf-8"))
        if not (speaker_resources / speaker_manifest["license_file"]).is_file():
            raise RuntimeError("Bundled CAM++ model license is missing")
        # Exercise the packaged interpreter, not the build venv: source-only imports
        # cannot catch missing native dependencies in the actual desktop environment.
        subprocess.run([str(python), "-I", "-B", "-c",
            "import bz2, io, lzma, ssl, sqlite3, zlib, numpy as np, lameenc, soundfile as sf, tokenizers; "
            "from importlib.metadata import version; "
            "from importlib.util import find_spec; "
            "from nola_translator_engine.backend.app import create_app; "
            "assert find_spec('onnxruntime') is None and find_spec('crispasr') is None; "
            "assert '/api/v2/health/ready' in create_app().openapi()['paths']; "
            "from xml.etree.ElementTree import fromstring; assert fromstring('<probe/>').tag == 'probe'; "
            "assert all(find_spec(name) is None for name in ('scipy','kokoro','qwen_tts','transformers',"
            "'espeakng_loader','phonemizer','babel','torch')); "
            "assert version('tokenizers') == '0.23.1'; "
            "assert sqlite3.connect(':memory:').execute('select 1').fetchone() == (1,); "
            "encoder = lameenc.Encoder(); encoder.set_bit_rate(128); encoder.set_in_sample_rate(24000); encoder.set_channels(1); "
            "encoded = encoder.encode(np.zeros(2400, dtype='<i2').tobytes()) + encoder.flush(); "
            "decoded, rate = sf.read(io.BytesIO(encoded)); assert rate == 24000 and decoded.size > 0"],
            cwd=staging if smoke_env else None, env=smoke_env, check=True)
        versions = sorted(f"{d.metadata['Name']}=={d.version}"
                          for d in importlib.metadata.distributions(path=[str(site_packages)]))
        digest = hashlib.sha256(json.dumps({"python": sys.version, "dependencies": versions}, sort_keys=True).encode())
        for source in sorted(
            path for path in engine.rglob("*")
            if path.suffix in (".py", ".onnx", ".LICENSE", ".dll", ".dylib", ".so") or path.name in ("speaker_campplus.json", "translation-prompts.json", "local-rules.json", "component-wheels.json")
        ):
            digest.update(source.relative_to(engine).as_posix().encode())
            digest.update(source.read_bytes())
        (staging / "runtime-base.json").write_text(json.dumps({
            "fingerprint": digest.hexdigest(), "pythonAbi": abi,
            "dependencies": versions,
        }, indent=2), encoding="utf-8")
        if destination.exists():
            if not (destination / "runtime-base.json").is_file():
                raise RuntimeError("Refusing to replace an unrecognized runtime directory")
            destination.rename(backup)
            moved_old = True
        try:
            for attempt in range(20):
                try:
                    staging.rename(destination)
                    break
                except PermissionError:
                    if attempt == 19:
                        raise
                    time.sleep(0.25)
        except BaseException:
            if moved_old:
                backup.rename(destination)
            raise
        if moved_old:
            remove_owned(backup)
        print(f"Python 3.12 base runtime: {destination}")
    finally:
        remove_owned(staging)


if __name__ == "__main__":
    main()
