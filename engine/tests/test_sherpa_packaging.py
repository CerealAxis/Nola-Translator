from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]


def test_windows_base_runtime_pins_verified_sherpa_wheels():
    requirements = (ROOT / "engine" / "requirements-base.txt").read_text(encoding="utf-8")
    assert "sherpa_onnx-2.0.3-cp312-cp312-win_amd64.whl" in requirements
    assert "sha256=3bb7862b9e02c78deda2d201d56e1dacc203a1519d4b800782a471e1f0a9a18e" in requirements
    assert "sherpa_onnx_core-2.0.3-py3-none-win_amd64.whl" in requirements
    assert "sha256=798ba3803b6461bac9eca5a7f3927f04e7a54173155e3f0479e6abd89bb4bc59" in requirements
    assert "engine\\requirements-base.txt" in (ROOT / "scripts" / "build-python-base.ps1").read_text(encoding="utf-8")
    verifier = (ROOT / "scripts" / "build-python-runtime.py").read_text(encoding="utf-8")
    assert "import io, ssl, sqlite3, numpy as np, lameenc, soundfile as sf" in verifier
    assert "sherpa_onnx" in verifier
    assert "version('sherpa-onnx-core') == '2.0.3'" in verifier
