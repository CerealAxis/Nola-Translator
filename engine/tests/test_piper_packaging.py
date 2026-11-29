from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
PIPER_SHA256 = "5da9bfdb05dfe15da3536859d422e605483ffa6d2b3ec2c5b9593bae6b5aa6a4"


def test_windows_runtime_installs_pinned_piper_without_replacing_directml() -> None:
    requirements = (ROOT / "engine" / "requirements-base.txt").read_text(encoding="utf-8")
    build = (ROOT / "scripts" / "build-python-base.ps1").read_text(encoding="utf-8")
    install = (ROOT / "scripts" / "install-engine.ps1").read_text(encoding="utf-8")
    verifier = (ROOT / "scripts" / "build-python-runtime.py").read_text(encoding="utf-8")

    assert "onnxruntime-directml==1.24.4" in requirements
    assert "pathvalidate==3.3.1" in requirements
    for script in (build, install):
        assert "piper_tts-1.8.0-cp39-abi3-win_amd64.whl" in script
        assert PIPER_SHA256 in script
        assert "--no-deps" in script
    assert "version('piper-tts') == '1.8.0'" in build
    assert "import io, ssl, sqlite3, numpy as np, lameenc, soundfile as sf, piper, sherpa_onnx" in verifier
