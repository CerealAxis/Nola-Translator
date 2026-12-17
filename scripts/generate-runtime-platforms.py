"""Pin Linux and macOS runtime artifacts using upstream SHA256 metadata."""
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
import json
from pathlib import Path
import re
from urllib.parse import unquote, urldefrag
from urllib.request import Request, urlopen


def fetch(url, **headers):
    return urlopen(Request(url, headers=headers), timeout=40)


@lru_cache(None)
def assets(repo, version):
    with fetch(f"https://api.github.com/repos/{repo}/releases/tags/{version}") as response:
        return {item["name"]: item for item in json.load(response)["assets"]}


def github(repo, version, name):
    item = assets(repo, version)[name]
    return dict(url=item["browser_download_url"], bytes=item["size"],
                sha256=item["digest"].removeprefix("sha256:"))


@lru_cache(None)
def pypi(package, version, target):
    with fetch(f"https://pypi.org/pypi/{package}/{version}/json") as response:
        files = json.load(response)["urls"]
    platform = {"linux-x64": "linux", "darwin-arm64": "macosx", "darwin-x64": "macosx"}[target]
    arch = "arm64" if target == "darwin-arm64" else "x86_64"
    item = next(file for file in files if not file["yanked"] and platform in file["filename"]
                and file["filename"].endswith(f"_{arch}.whl")
                and re.search(r"-(cp312|py3)-(cp312|none)-", file["filename"]))
    return dict(url=item["url"], filename=item["filename"], bytes=item["size"],
                sha256=item["digests"]["sha256"])


def torch_wheel(channel, package, version):
    with fetch(f"https://download.pytorch.org/whl/{channel}/{package}/") as response:
        links = re.findall(r'<a href="([^"]+)"', response.read().decode())
    url, fragment = urldefrag(next(link for link in links if
        unquote(link.split("/")[-1]).startswith(f"{package}-{version}+{channel}-")
        and re.search(r"-(cp312-cp312|py3-none)-[\w.]+_x86_64.whl", link)))
    with fetch(url, Range="bytes=0-0") as response:
        size = int(response.headers.get("Content-Range", "").split("/")[-1] or response.headers["Content-Length"])
    digest = fragment.removeprefix("sha256=")
    if not re.fullmatch("[a-f0-9]{64}", digest):
        raise ValueError(f"Missing SHA256 for {url}")
    return dict(url=url, filename=unquote(url.split("/")[-1]), sha256=digest, bytes=size)


def recipe(target, channel, version, vision):
    backend = "cuda" if channel.startswith("cu") else "rocm" if channel.startswith("rocm") else channel
    label = {"cu132": "CUDA 13.2", "cu126": "CUDA 12.6", "rocm7.2": "ROCm 7.2"}.get(channel, backend.upper())
    def wheel(package, release):
        return torch_wheel(channel, package, release) if target == "linux-x64" else pypi(package, release, target)
    requirements = ["numpy==1.26.4", "sentencepiece==0.2.1", "librosa==0.11.0"]
    if target == "darwin-x64":
        requirements.extend(["transformers==4.46.3", "accelerate==1.1.1"])
    else:
        requirements.extend(["transformers==5.17.0", "accelerate==1.15.0", "funasr==1.4.16"])
        if version != "2.9.1":
            requirements.append("compressed-tensors==0.19.0")
        if backend == "cuda":
            requirements.append("bitsandbytes==0.50.2")
    return dict(id=f"torch-{version}-{channel}".replace(".", "-"), name=f"Torch {version} ({label})",
                backend=backend, pythonAbi=f"cp312-{target}", torchVersion=version,
                indexUrl=f"https://download.pytorch.org/whl/{channel}" if target == "linux-x64" else "https://pypi.org/simple/",
                wheel=wheel("torch", version), companions=[wheel("torchvision", vision)], requirements=requirements)


def llama(target):
    version = "b12650"
    if target == "linux-x64":
        builds = [("cpu", ""), ("vulkan", "vulkan-"), ("cuda", "cuda-12.8-"), ("cuda", "cuda-13.5-"),
                  ("openvino", "openvino-2026.4.1-"), ("sycl", "sycl-fp16-"), ("rocm", "rocm-10.0-")]
    else:
        builds = [("metal" if target.endswith("arm64") else "cpu", "")]
    for backend, variant in builds:
        platform, arch = target.split("-")
        stem = f"{version}-bin-{'ubuntu' if platform == 'linux' else 'macos'}-{variant}{arch}.tar.gz"
        label = variant.rstrip("-") or backend
        package = github("ggml-org/llama.cpp", version, f"llama-{stem}")
        if backend == "cuda":
            package["companions"] = [github("ggml-org/llama.cpp", version, f"cudart-llama-{stem}")]
        yield dict(id=f"llama-{version}-{label}".replace(".", "-"), name=f"llama.cpp {version} ({label.upper()})",
                   architecture=arch, kind="llama", backend=backend, version=version, **package)


def crisp(target):
    if target == "darwin-x64":
        return  # Upstream ships only a CLI for Intel Mac, without the Python binding's dylib.
    version = "0.8.55"
    cpu = pypi("crispasr", version, target)
    cpu["name"] = cpu.pop("filename")
    for backend in (["metal"] if target == "darwin-arm64" else ["vulkan", "cuda", "hip", "cpu"]):
        files = [cpu]
        if backend not in ("cpu", "metal"):
            name = f"crispasr-{version}+{backend}-py3-none-manylinux_2_35_x86_64.whl"
            files.append(dict(name=name, **github("CrispStrobe/CrispASR", f"v{version}", name)))
        yield dict(id=f"crispasr-{version}-{backend}".replace(".", "-"), name=f"CrispASR {version} ({backend.upper()})",
                   version=version, backend=backend, files=files)


def onnx(target):
    if target == "linux-x64":
        builds = [("cpu", "onnxruntime", "1.32.0"), ("cuda", "onnxruntime-gpu", "1.32.0"),
                  ("openvino", "onnxruntime-openvino", "1.24.1")]
    else:
        builds = [("coreml", "onnxruntime", "1.23.2")]
        if target == "darwin-arm64":
            builds.insert(0, ("coreml", "onnxruntime", "1.32.0"))
    for backend, package, version in builds:
        yield dict(backend=backend, version=version, **pypi(package, version, target))


if __name__ == "__main__":
    combinations = {
        "linux-x64": [(channel, "2.14.1", "0.29.1") for channel in ("cpu", "cu132", "cu126", "xpu", "rocm7.2")],
        "darwin-x64": [("cpu", "2.2.2", "0.17.2")],
        "darwin-arm64": [("mps", "2.15.0", "0.29.2"), ("mps", "2.9.1", "0.24.1")],
    }
    with ThreadPoolExecutor(8) as pool:
        recipes = {key: [pool.submit(recipe, key, *args) for args in rows] for key, rows in combinations.items()}
        targets = {key: dict(packages=list(llama(key)), onnx=list(onnx(key)), crisp=list(crisp(key)),
                             recipes=[task.result() for task in tasks]) for key, tasks in recipes.items()}
    path = Path(__file__).resolve().parents[1] / "src/shared/runtime-platforms.json"
    path.write_text(json.dumps(targets, indent=2) + "\n", encoding="utf-8")
