from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]


def test_runtime_pins_kokoro_and_offline_phonemizer_components() -> None:
    requirements = (ROOT / "engine" / "requirements-base.txt").read_text(encoding="utf-8")
    build = (ROOT / "scripts" / "build-python-base.ps1").read_text(encoding="utf-8")
    install = (ROOT / "scripts" / "install-engine.ps1").read_text(encoding="utf-8")
    verifier = (ROOT / "scripts" / "build-python-runtime.py").read_text(encoding="utf-8")

    assert "phonemizer_fork-3.3.2-py3-none-any.whl" in requirements
    assert "97305c76f4183b3825dae8f4c032265fe78c9946ce58c47d4b62161349264b74" in requirements
    assert "espeakng_loader-0.2.4-py3-none-win_amd64.whl" in requirements
    assert "41f1e08ac9deda2efd1ea9de0b81dab9f5ae3c4b24284f76533d0a7b1dd7abd7" in requirements
    for script in (build, install):
        assert "kokoro-0.9.4-py3-none-any.whl" in script
        assert "a129dc6364a286bd6a92c396e9862459d3d3e45f2c15596ed5a94dcee5789efd" in script
        assert "--no-deps" in script
    assert "version('kokoro') == '0.9.4'" in build
    assert "version('kokoro') == '0.9.4'" in verifier
