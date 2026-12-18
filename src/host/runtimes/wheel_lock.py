"""Verify an offline wheelhouse's hashes and dependency closure before installation."""
import email
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import zipfile

from pip._vendor.packaging.requirements import Requirement
from pip._vendor.packaging.utils import canonicalize_name

folder, lock = map(Path, sys.argv[1:])
request = json.load(sys.stdin)
versions = {}
for item in request["files"]:
    with zipfile.ZipFile(folder / item["name"]) as wheel:
        names = [name for name in wheel.namelist() if name.endswith(".dist-info/METADATA")]
        assert len(names) == 1 and wheel.getinfo(names[0]).file_size < 8 * 1024 * 1024, "invalidPackage"
        data = email.message_from_bytes(wheel.read(names[0]))
        for dependency in data.get_all("Requires-Dist", []):
            assert Requirement(dependency).url is None, "invalidPackage"
    key = canonicalize_name(data["Name"])
    version = data["Version"]
    assert re.fullmatch(r"[a-z0-9][a-z0-9-]*", key) and key not in versions, "invalidPackage"
    assert re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9+_.!-]*", version), "invalidPackage"
    versions[key] = f"{key}=={version} --hash=sha256:{item['sha256']}"

lock.write_text("\n".join(versions.values()) + "\n", encoding="utf-8")
os.environ["PIP_CONFIG_FILE"] = os.devnull
verify = [sys.executable, "-I", "-m", "pip", "--isolated", "install", "--disable-pip-version-check",
          "--no-cache-dir", "--no-index", "--find-links", str(folder), "--only-binary=:all:",
          "--dry-run", "--ignore-installed", "--target", str(lock.parent / "target")]
subprocess.run([*verify, "--require-hashes", "-r", str(lock)], check=True)
subprocess.run([*verify, *(str(folder / f["name"]) for f in request["pinned"]),
                *request["requirements"]], check=True)
