"""Manual download instructions must match the manifests accepted by offline import."""
import json
from pathlib import Path
import subprocess
import sys

from nola_translator_engine.models.crisp_catalog import LLAMA_TTS_SPECS
from nola_translator_engine.offline_models import catalog_specs
from nola_translator_engine.resources import RESOURCE_BY_ID

ROOT = Path(__file__).resolve().parents[3]
OUTPUT = ROOT / "src/shared/model-import-catalog.json"


def test_llama_tts_models_are_publicly_available():
    llama_ids = {spec.model_id for spec in LLAMA_TTS_SPECS}
    generated_ids = {entry["id"] for entry in json.loads(OUTPUT.read_text("utf-8"))}

    assert llama_ids <= catalog_specs().keys()
    assert llama_ids <= RESOURCE_BY_ID.keys()
    assert llama_ids <= generated_ids


def test_snapshot_templates_are_downloadable_and_runtime_template_is_not_required():
    entries = {entry["id"]: entry for entry in json.loads(OUTPUT.read_text("utf-8"))}
    for model_id in ("qwen3-asr-0.6b-hf", "qwen3-asr-1.7b-hf"):
        for source in entries[model_id]["sources"].values():
            assert "chat_template.jinja" in {file["path"] for file in source["files"]}
    # Hy-MT2 7B's template is embedded in the application, not an import prerequisite.
    for source in entries["hy-mt2-7b-q4-k-m"]["sources"].values():
        assert len(source["files"]) == 1
        assert source["files"][0]["path"].endswith(".gguf")


def test_generated_catalog_is_current():
    result = subprocess.run(
        [sys.executable, str(ROOT / "scripts/generate-model-import-catalog.py"), "--check"],
        capture_output=True, text=True,
    )
    assert result.returncode == 0, result.stdout + result.stderr


def test_alternate_source_retains_its_independent_files():
    entries = {entry["id"]: entry for entry in json.loads(OUTPUT.read_text("utf-8"))}
    sources = entries["hy-mt2-1.8b-q3-k-m"]["sources"]
    hf, modelscope = sources["huggingface"], sources["modelscope"]
    assert hf["revision"] != modelscope["revision"]
    assert hf["files"][0]["size"] != modelscope["files"][0]["size"]
    assert hf["files"][0]["url"].startswith("https://huggingface.co/unsloth/")
    assert modelscope["files"][0]["url"].startswith("https://www.modelscope.cn/models/fss618/")
