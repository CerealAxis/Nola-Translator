"""Manual download instructions must match the manifests accepted by offline import."""
import json
from pathlib import Path
import subprocess
import sys

from nola_translator_engine.models.crisp_catalog import (
    ADDITIONAL_TTS_SPECS,
    LLAMA_TTS_SPECS,
    QWEN3_TTS_SPECS,
)
from nola_translator_engine.models.ocr_catalog import HF_OCR_REPO, HF_OCR_REVISION, OcrModelSpec
from nola_translator_engine.models.kokoro_catalog import KOKORO_SPECS
from nola_translator_engine.models.piper_onnx_catalog import PIPER_ONNX_SPECS
from nola_translator_engine.models.qwen35_catalog import QWEN35_SPECS
from nola_translator_engine.offline_models import VISUAL_SPECS, catalog_specs
from nola_translator_engine.resources import RESOURCE_BY_ID

ROOT = Path(__file__).resolve().parents[3]
OUTPUT = ROOT / "src/shared/model-import-catalog.json"


def test_llama_tts_models_are_publicly_available():
    llama_ids = {spec.model_id for spec in LLAMA_TTS_SPECS}
    generated_ids = {entry["id"] for entry in json.loads(OUTPUT.read_text("utf-8"))}

    assert llama_ids <= catalog_specs().keys()
    assert llama_ids <= RESOURCE_BY_ID.keys()
    assert llama_ids <= generated_ids


def test_manual_catalog_matches_every_supported_source_and_file():
    entries = {entry["id"]: entry for entry in json.loads(OUTPUT.read_text("utf-8"))}
    specs = catalog_specs()
    tts_ids = {spec.model_id for spec in QWEN3_TTS_SPECS + ADDITIONAL_TTS_SPECS + PIPER_ONNX_SPECS + KOKORO_SPECS}
    assert entries.keys() == specs.keys()
    for model_id, spec in specs.items():
        assert entries[model_id]["name"]
        family = entries[model_id]["family"]
        if model_id in VISUAL_SPECS:
            assert family == "visual"
        elif model_id in tts_ids:
            assert family == "tts"
        else:
            assert family in ("recognition", "translation")
        expected_sources = {"huggingface", "hf-mirror"}
        if isinstance(spec, OcrModelSpec) and not spec.has_hf_snapshot:
            expected_sources.clear()
        if spec.modelscope_repo:
            expected_sources.add("modelscope")
        assert entries[model_id]["sources"].keys() == expected_sources
        for source, record in entries[model_id]["sources"].items():
            revision = spec.modelscope_revision if source == "modelscope" else spec.revision
            repo = spec.repo
            if source != "modelscope" and isinstance(spec, OcrModelSpec):
                repo, revision = HF_OCR_REPO, HF_OCR_REVISION
            assert record["revision"] == revision
            if source == "modelscope":
                assert record["repositoryUrl"] == (
                    f"https://modelscope.cn/models/{spec.modelscope_repo}/files?Revision={revision}"
                )
            else:
                host = "huggingface.co" if source == "huggingface" else "hf-mirror.com"
                assert record["repositoryUrl"] == f"https://{host}/{repo}/tree/{revision}"
            assert record["files"] == [
                {"path": file.path, "size": file.size, "url": spec.url_for(file, source=source)}
                for file in spec.files_for(source)
            ]


def test_retired_translation_families_are_not_downloadable():
    generated_ids = {entry["id"] for entry in json.loads(OUTPUT.read_text("utf-8"))}

    assert not any(model_id.startswith(("wmt21-", "madlad400-")) for model_id in generated_ids)


def test_qwen35_catalog_contains_retained_quantization_matrix():
    entries = {entry["id"]: entry for entry in json.loads(OUTPUT.read_text("utf-8"))}
    qwen_entries = {
        model_id: entry
        for model_id, entry in entries.items()
        if model_id.startswith("qwen35-")
    }

    assert len(QWEN35_SPECS) == len(qwen_entries) == 10
    for spec in QWEN35_SPECS:
        assert set(qwen_entries[spec.model_id]["sources"]) >= {"huggingface", "hf-mirror"}
    assert all(
        source["revision"] == spec.revision
        for spec in QWEN35_SPECS
        for source in qwen_entries[spec.model_id]["sources"].values()
    )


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
