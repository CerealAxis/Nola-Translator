import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
QWEN_TTS_SHA256 = "11a290d8dabc7ef91a90c54478c8ab19b3edb1d85c0882313721892bdc4af15d"


def test_windows_runtime_pins_qwen_tts_without_upstream_dependency_downgrades() -> None:
    build = (ROOT / "scripts" / "build-python-base.ps1").read_text(encoding="utf-8")
    install = (ROOT / "scripts" / "install-engine.ps1").read_text(encoding="utf-8")
    verifier = (ROOT / "scripts" / "build-python-runtime.py").read_text(encoding="utf-8")
    project = (ROOT / "engine" / "pyproject.toml").read_text(encoding="utf-8")

    for script in (build, install):
        assert "qwen_tts-0.1.1-py3-none-any.whl" in script
        assert QWEN_TTS_SHA256 in script
        assert "--no-deps" in script
    assert "version('qwen-tts') == '0.1.1'" in build
    assert "version('qwen-tts') == '0.1.1'" in verifier
    assert '"librosa==1.0.0"' in project
    assert '"qwen-tts' not in project


def test_every_python_runtime_recipe_pins_qwen_compatible_audio_dependency() -> None:
    catalog = json.loads((ROOT / "build" / "runtime-recipes.json").read_text(encoding="utf-8"))
    generator = (ROOT / "scripts" / "generate-runtime-catalog.py").read_text(encoding="utf-8")

    assert catalog["recipes"]
    assert all("librosa==1.0.0" in recipe["requirements"] for recipe in catalog["recipes"])
    assert "'librosa==1.0.0'" in generator
