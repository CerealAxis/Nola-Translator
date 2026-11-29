"""ResourceManager directory layout, install flow, and legacy cleanup (fake fetcher, no network)."""

import asyncio
import errno
from hashlib import sha256
from pathlib import Path
import threading

import pytest

from nola_translator_engine import resources as resources_module
from nola_translator_engine.models.inpaint_catalog import INPAINT_RESOURCE_ID
from nola_translator_engine.models.ocr_catalog import (COMIC_DETECTOR_ID, OCR_SPECS, RFDETR_SEG_ID,
    LAMA_ONNX_ID, LAMA_MANGA_ONNX_ID, ANGLENET_ID, COMIC_FONT_CLASSIFIER_ID, COMIC_YUZU_FONT_ID)
from nola_translator_engine.models.manager import FileEntry, ModelDiskSpaceError, ModelSpec
from nola_translator_engine.models.manager import ModelStorageError
from nola_translator_engine.models.registry import CustomFile, CustomModelEntry, CustomModelRegistry
from nola_translator_engine.protocol import ResourceRecord
from nola_translator_engine.resources import (
    HYMT2_RESOURCE_ID,
    HYMT2_Q3_RESOURCE_ID,
    HYMT2_IQ2_RESOURCE_ID,
    HYMT2_7B_RESOURCE_ID,
    INDEX_TRANSLATE_RESOURCE_IDS,
    INDEX_TRANSLATE_TRANSFORMERS_IDS,
    CRISP_ASR_SPECS,
    FUN_ASR_PYTORCH_SPECS,
    QWEN3_ASR_GGUF_SPECS,
    SHERPA_ONNX_ASR_SPECS,
    QWEN3_TTS_SPECS,
    ADDITIONAL_TTS_SPECS,
    PIPER_ONNX_SPECS,
    KOKORO_SPECS,
    QWEN35_SPECS,
    OCR_RESOURCE_ID,
    INDEX_TRANSLATE_SPECS,
    QWEN_06B_RESOURCE_ID,
    QWEN_RESOURCE_ID,
    SENSEVOICE_RESOURCE_ID,
    ResourceActionError,
    ResourceManager,
)


def test_v123_paddleocr_vl_install_is_completed_locally(tmp_path, monkeypatch):
    config = resources_module.PADDLEOCR_VL_GENERATION_CONFIG
    generation = resources_module.PADDLEOCR_VL_GENERATION_ENTRY
    assert len(config) == generation.size
    assert sha256(config).hexdigest() == generation.sha256
    legacy = FileEntry("weights.bin", 7, sha256(b"weights").hexdigest())
    spec = ModelSpec(
        "paddleocr-vl-1.6-onnx", "paddleocr-vl-1.6-onnx", "owner/model", "revision",
        (legacy, generation),
    )
    monkeypatch.setattr(resources_module, "PADDLEOCR_VL", spec)
    target = tmp_path / spec.directory
    target.mkdir()
    (target / legacy.path).write_bytes(b"weights")

    manager = ResourceManager(tmp_path, lambda _: None)

    assert (target / generation.path).read_bytes() == config
    assert manager.models.is_installed(spec) is True


def test_v123_m2m100_identity_and_builtin_weights_are_retired(tmp_path):
    registry = CustomModelRegistry(tmp_path)
    entry = CustomModelEntry(
        repo="owner/legacy-m2m100",
        revision="a" * 40,
        adapter_id="m2m100",
        slot="translation",
        name="Legacy M2M100",
        directory="legacy-custom-m2m100",
        files=(CustomFile("model.bin", 1, sha256(b"x").hexdigest()),),
    )
    registry.put(entry)
    custom_directory = tmp_path / entry.resolved_directory
    custom_directory.mkdir()
    (custom_directory / "model.bin").write_bytes(b"x")
    builtin_directory = tmp_path / "m2m100-418m"
    builtin_directory.mkdir()
    (builtin_directory / "pytorch_model.bin").write_bytes(b"remove")
    similarly_named = tmp_path / "m2m100-418m-backup"
    similarly_named.mkdir()
    (similarly_named / "pytorch_model.bin").write_bytes(b"keep")

    manager = ResourceManager(tmp_path, lambda _: None)

    assert manager.registry.get(entry.resource_id) is None
    assert CustomModelRegistry(tmp_path).get(entry.resource_id) is None
    assert manager.is_registered(entry.resource_id) is False
    assert all(record.resourceId != entry.resource_id for record in manager.list())
    assert (custom_directory / "model.bin").read_bytes() == b"x"
    assert not builtin_directory.exists()
    assert (similarly_named / "pytorch_model.bin").read_bytes() == b"keep"


@pytest.mark.parametrize('spec', CRISP_ASR_SPECS, ids=lambda spec: spec.model_id)
def test_native_recognition_catalog_resolves_primary_weight(tmp_path, spec):
    manager = ResourceManager(tmp_path, lambda _: None)
    assert manager.recognition_weight_path(spec.model_id) == tmp_path / spec.directory / spec.files[0].path


def test_additional_tts_catalog_registers_all_verified_variants(tmp_path):
    manager = ResourceManager(tmp_path, lambda _: None)
    existing = {
        'tts-kokoro-crisp-q8-0',
        'tts-piper-crisp-en-gb-cori-medium',
        'tts-cosyvoice3-crisp-0.5b-q4-k',
    }
    expected_new = {
        'tts-kokoro-crisp-f16',
        'tts-kokoro-llama-f32',
        'tts-piper-crisp-de-de-eva-k-x-low',
        'tts-piper-crisp-de-de-karlsson-low',
        'tts-piper-crisp-de-de-kerstin-low',
        'tts-piper-crisp-de-de-mls-medium',
        'tts-piper-crisp-de-de-ramona-low',
        'tts-piper-crisp-de-de-thorsten-high',
        'tts-piper-crisp-de-de-thorsten-medium',
        'tts-piper-crisp-de-de-thorsten-emotional-medium',
        'tts-piper-crisp-en-us-libritts-r-medium',
        'tts-cosyvoice3-crisp-0.5b-f16',
        'tts-cosyvoice3-crisp-0.5b-rl-q4-k',
        'tts-cosyvoice3-crisp-0.5b-rl-f16',
    }

    assert {spec.model_id for spec in ADDITIONAL_TTS_SPECS} == existing | expected_new
    assert all(entry.sha256 or entry.blob_sha1
               for spec in ADDITIONAL_TTS_SPECS for entry in spec.files)
    assert manager.adapter_for('tts-kokoro-llama-f32') == 'llama.cpp'
    assert manager.adapter_for('tts-kokoro-crisp-f16') == 'crisp-tts'
    assert manager.record('tts-kokoro-llama-f32').provider == 'llama.cpp'
    assert manager.record('tts-kokoro-llama-f32').languages == ['en']
    assert manager.record('tts-piper-crisp-de-de-kerstin-low').languages == ['de']
    assert manager.record('tts-piper-crisp-en-us-libritts-r-medium').languages == ['en']


def _tiny_qwen() -> tuple[ModelSpec, dict[str, bytes]]:
    payloads = {
        "config.json": b'{"tiny": true}',
        "model.safetensors": b"T" * 64,
    }
    spec = ModelSpec(
        model_id=QWEN_RESOURCE_ID,
        directory=QWEN_RESOURCE_ID,
        repo="Qwen/Qwen3-ASR-1.7B-hf",
        revision="pinned-test-revision",
        files=tuple(
            FileEntry(path, len(data), sha256(data).hexdigest())
            for path, data in payloads.items()
        ),
    )
    return spec, {spec.url_for(entry): payloads[entry.path] for entry in spec.files}


def test_resource_install_maps_full_disk_to_storage_error():
    error = OSError(errno.ENOSPC, "no space left on device")
    assert ResourceManager._error_code(error) == "diskSpaceInsufficient"
    assert ResourceManager._error_code(ModelDiskSpaceError(10, 9)) == "diskSpaceInsufficient"


def _tiny_hymt2() -> tuple[ModelSpec, dict[str, bytes]]:
    data = b"GGUF-TEST" * 8
    spec = ModelSpec(
        model_id=HYMT2_RESOURCE_ID,
        directory=HYMT2_RESOURCE_ID,
        repo="tencent/Hy-MT2-1.8B-GGUF",
        revision="pinned-test-revision",
        files=(FileEntry("Hy-MT2-1.8B-Q4_K_M.gguf", len(data), sha256(data).hexdigest()),),
    )
    return spec, {spec.url_for(spec.files[0]): data}


@pytest.mark.parametrize("path", ["a\\..\\..\\x", "C:\\x", "\\x", "../x"])
def test_file_entry_rejects_paths_outside_model_directory(path: str) -> None:
    with pytest.raises(ModelStorageError):
        FileEntry(path, 1, "0" * 64)


def test_file_entry_allows_nested_snapshot_paths() -> None:
    assert FileEntry("a/b", 1, "0" * 64).path == "a/b"


def test_comic_font_classifier_resource_is_pinned_and_uses_managed_directory(tmp_path: Path) -> None:
    from nola_translator_engine.models.ocr_catalog import COMIC_FONT_CLASSIFIER

    manager = ResourceManager(tmp_path / "models", lambda _event: None)
    spec = manager._spec(COMIC_FONT_CLASSIFIER_ID)
    assert spec == COMIC_FONT_CLASSIFIER
    assert spec.directory == "comic-font-classifier-onnx"
    assert [entry.path for entry in spec.files] == ["model.onnx", "model_config.yaml"]
    assert [entry.size for entry in spec.files] == [64_057_660, 76_406]
    assert spec.files[0].sha256 == "44aa3d46804aa55b7841a0eb6dcc9bb72badd6d01645e5c7448a70525655b7b6"
    assert spec.files[1].sha256 == "eb33dd3ed758879cf555923ae1c5af08f067995eee4ebd54d269cfb4ed905f79"
    assert spec.url_for(spec.files[0]) == (
        "https://huggingface.co/storia/font-classify-onnx/resolve/"
        "86a4e773157cfc4db41844742851385bd5e5d1ca/model.onnx"
    )
    assert manager.models.model_path(spec) == tmp_path / "models" / "comic-font-classifier-onnx"


def _fetcher(payloads: dict[str, bytes]):
    def fetch(url: str, destination: Path, progress) -> None:
        data = payloads[url]
        with destination.open("wb") as output:
            half = len(data) // 2
            written = 0
            for piece in (data[:half], data[half:]):
                if not piece:
                    continue
                output.write(piece)
                written += len(piece)
                progress(written, len(data))

    return fetch


def test_yuzu_font_model_and_labels_use_pinned_independent_repositories(tmp_path: Path) -> None:
    from nola_translator_engine.models.ocr_catalog import COMIC_YUZU_FONT
    manager = ResourceManager(tmp_path / "models", lambda _event: None)
    assert manager._spec(COMIC_YUZU_FONT_ID) == COMIC_YUZU_FONT
    assert COMIC_YUZU_FONT.total_bytes == 145_180_174
    assert COMIC_YUZU_FONT.url_for(COMIC_YUZU_FONT.files[0]).endswith("/7f6d0bdd51140ddb9f08356519cc024c1452483a/font-detector.onnx")
    assert COMIC_YUZU_FONT.url_for(COMIC_YUZU_FONT.files[1]) == "https://huggingface.co/fffonion/yuzumarker-font-detection/resolve/7484242bb840f39e27f10df8ade1f8a9a8fa8f53/font-labels-ex.json"
    assert manager.record(COMIC_YUZU_FONT_ID).kind == "detectModel"


def test_list_returns_every_builtin_resource(tmp_path: Path) -> None:
    manager = ResourceManager(tmp_path / "models", lambda _event: None)
    records = manager.list()

    assert [record.resourceId for record in records] == [
        QWEN_RESOURCE_ID,
        QWEN_06B_RESOURCE_ID,
        SENSEVOICE_RESOURCE_ID,
        HYMT2_RESOURCE_ID,
        HYMT2_Q3_RESOURCE_ID,
        HYMT2_IQ2_RESOURCE_ID,
        *INDEX_TRANSLATE_RESOURCE_IDS,
        *INDEX_TRANSLATE_TRANSFORMERS_IDS,
        *(spec.model_id for spec in QWEN3_ASR_GGUF_SPECS),
        *(spec.model_id for spec in FUN_ASR_PYTORCH_SPECS),
            *(spec.model_id for spec in SHERPA_ONNX_ASR_SPECS),
        *(spec.model_id for spec in CRISP_ASR_SPECS),
        HYMT2_7B_RESOURCE_ID,
        *(spec.model_id for spec in resources_module.HYMT2_ADDITIONAL_GGUF_SPECS),
        *(spec.model_id for spec in resources_module.HYMT2_COMMUNITY_GGUF_SPECS),
        *(spec.model_id for spec in resources_module.HYMT2_TRANSFORMERS_SPECS),
        *(spec.model_id for spec in resources_module.HYMT3_GGUF_SPECS),
        *(spec.model_id for spec in resources_module.HYMT3_COMMUNITY_GGUF_SPECS),
        *(spec.model_id for spec in resources_module.HYMT3_TRANSFORMERS_SPECS),
        *(spec.model_id for spec in QWEN3_TTS_SPECS),
        *(spec.model_id for spec in ADDITIONAL_TTS_SPECS),
        *(spec.model_id for spec in PIPER_ONNX_SPECS),
        *(spec.model_id for spec in KOKORO_SPECS),
        *(spec.model_id for spec in QWEN35_SPECS),
        *OCR_SPECS,
        INPAINT_RESOURCE_ID,
        COMIC_DETECTOR_ID,
        RFDETR_SEG_ID,
        LAMA_ONNX_ID,
        LAMA_MANGA_ONNX_ID,
        ANGLENET_ID,
        COMIC_FONT_CLASSIFIER_ID,
        COMIC_YUZU_FONT_ID,
    ]
    assert QWEN_RESOURCE_ID == "qwen3-asr-1.7b-hf"
    assert QWEN_06B_RESOURCE_ID == "qwen3-asr-0.6b-hf"
    assert SENSEVOICE_RESOURCE_ID == "sensevoice-small"
    assert HYMT2_RESOURCE_ID == "hy-mt2-1.8b-q4-k-m"

    qwen, qwen_small, sensevoice, hymt2, hymt2_q3, hymt2_iq2 = records[:6]
    assert qwen.kind == "recognitionModel"
    assert qwen.provider == "qwen3-asr"
    assert qwen.name == "Qwen3-ASR 1.7B"
    assert qwen.downloadBytes == 4_087_646_324
    assert len(qwen.languages) == 30
    assert qwen.installed is False
    assert qwen.state == "idle"

    assert qwen_small.kind == "recognitionModel"
    assert qwen_small.provider == "qwen3-asr"
    assert qwen_small.name == "Qwen3-ASR 0.6B"
    assert qwen_small.downloadBytes == 1_576_381_331
    assert qwen_small.installed is False

    assert sensevoice.kind == "recognitionModel"
    assert sensevoice.provider == "sensevoice"
    assert sensevoice.name == "SenseVoiceSmall"
    assert sensevoice.downloadBytes == 936_694_116
    assert sensevoice.languages == ["zh", "en", "yue", "ja", "ko"]
    assert sensevoice.installed is False

    fun_asr = manager.record(FUN_ASR_PYTORCH_SPECS[0].model_id)
    assert fun_asr.provider == "funasr"
    assert fun_asr.name == "Fun-ASR Nano 2512"
    assert manager.adapter_for(fun_asr.resourceId) == "funasr"

    assert hymt2.kind == "translationModel"
    assert hymt2.provider == "hymt2"
    assert hymt2.name == "Hy-MT2 1.8B Q4_K_M"
    assert hymt2.downloadBytes == 1_133_080_448
    assert len(hymt2.languages) > 16
    assert hymt2.installed is False

    assert hymt2_q3.resourceId == HYMT2_Q3_RESOURCE_ID
    assert hymt2_q3.provider == "hymt2"
    assert hymt2_q3.downloadBytes == 951_022_560

    assert hymt2_iq2.resourceId == HYMT2_IQ2_RESOURCE_ID
    assert hymt2_iq2.provider == "hymt2"
    assert hymt2_iq2.downloadBytes == 722_666_176

    font_classifier = next(record for record in records if record.resourceId == COMIC_FONT_CLASSIFIER_ID)
    assert font_classifier.resourceId == COMIC_FONT_CLASSIFIER_ID
    assert font_classifier.kind == "detectModel"
    assert font_classifier.provider == "font-classifier"
    assert font_classifier.name == "Storia Font Classifier (ONNX)"
    assert font_classifier.downloadBytes == 64_134_066
    assert font_classifier.installed is False

    for record in records:
        if record.kind in ("detectModel", "inpaintModel"):
            assert record.languages == []
        else:
            assert record.languages
        assert ResourceRecord.model_validate(record.model_dump()) == record


def test_ppocrv6_resource_records_expose_the_real_loader_and_languages(tmp_path: Path) -> None:
    manager = ResourceManager(tmp_path / "models", lambda _event: None)
    records = {record.resourceId: record for record in manager.list()}

    assert records["pp-ocrv6-tiny-onnx"].provider == "pp-ocrv6"
    assert records["pp-ocrv6-tiny-pytorch"].provider == "pp-ocrv6-pytorch"
    assert records["pp-ocrv6-small-onnx"].name == "PP-OCRv6 Small"
    assert "ja" in records["pp-ocrv6-medium-pytorch"].languages
    assert "ko" not in records["pp-ocrv6-medium-pytorch"].languages


@pytest.mark.parametrize("spec", INDEX_TRANSLATE_SPECS)
def test_index_translate_presets_include_verified_vision_projector_and_use_llama(tmp_path, spec):
    manager = ResourceManager(tmp_path / "models", lambda _event: None)
    record = next(item for item in manager.list() if item.resourceId == spec.model_id)
    assert len(spec.files) == 2
    assert spec.files[0].path.endswith(".Q4_K_M.gguf")
    assert spec.files[1].path.endswith(".mmproj-Q8_0.gguf")
    assert all(entry.sha256 and len(entry.sha256) == 64 for entry in spec.files)
    assert record.downloadBytes == spec.total_bytes
    assert manager.adapter_for(spec.model_id) == "llama.cpp"
    capability = manager.configuration(spec.model_id)
    assert capability.engine == "llama"
    assert "ja" in capability.sourceLanguages
    assert "zh" in capability.targetLanguages
    from nola_translator_engine.translation.index_translate_languages import LANGUAGE_NAMES
    assert set(capability.targetLanguages) == set(LANGUAGE_NAMES)
    assert manager.translation_gguf_path(spec.model_id).name == spec.files[0].path


@pytest.mark.parametrize("spec", resources_module.INDEX_TRANSLATE_ADDITIONAL_GGUF_SPECS)
def test_index_translate_added_quantizations_keep_the_vision_projector(tmp_path, spec):
    from nola_translator_engine.local_call import find_vision_projector

    manager = ResourceManager(tmp_path / "models", lambda _event: None)
    model_dir = manager.model_path(spec.model_id)
    model_dir.mkdir(parents=True)
    for entry in spec.files:
        (model_dir / entry.path).touch()

    weight = manager.translation_gguf_path(spec.model_id)
    projector = find_vision_projector(model_dir, weight.name)
    assert spec.model_id in INDEX_TRANSLATE_RESOURCE_IDS
    assert manager.adapter_for(spec.model_id) == "llama.cpp"
    assert manager.record(spec.model_id).provider == "index-translate"
    assert manager.configuration(spec.model_id).engine == "llama"
    assert projector == model_dir / spec.files[1].path


@pytest.mark.parametrize(
    ("spec", "provider"),
    [
        *((spec, "hymt2") for spec in resources_module.HYMT2_COMMUNITY_GGUF_SPECS),
        *((spec, "hymt3") for spec in resources_module.HYMT3_COMMUNITY_GGUF_SPECS),
    ],
)
def test_hymt_community_quantizations_use_the_llama_adapter(tmp_path, spec, provider):
    manager = ResourceManager(tmp_path / "models", lambda _event: None)
    record = manager.record(spec.model_id)

    assert record.provider == provider
    assert record.downloadBytes == spec.total_bytes
    assert manager._spec(spec.model_id) is spec
    assert manager.adapter_for(spec.model_id) == "llama.cpp"
    assert manager.configuration(spec.model_id).engine == "llama"
    assert manager.translation_gguf_path(spec.model_id).name == spec.files[0].path


@pytest.mark.parametrize("spec", resources_module.INDEX_TRANSLATE_TRANSFORMERS_SPECS)
def test_index_translate_official_transformers_snapshots_use_pytorch(tmp_path, spec):
    manager = ResourceManager(tmp_path / "models", lambda _event: None)
    record = next(item for item in manager.list() if item.resourceId == spec.model_id)
    assert manager.adapter_for(spec.model_id) == "index-translate-transformers"
    assert record.provider == "index-translate-transformers"
    assert record.downloadBytes == spec.total_bytes
    assert all(entry.sha256 or entry.blob_sha1 for entry in spec.files)
    capability = manager.configuration(spec.model_id)
    assert capability.engine == "pytorch"
    assert set(capability.targetLanguages) == set(resources_module.INDEX_TRANSLATE_LANGUAGE_NAMES)


def test_hymt2_7b_uses_official_text_weights_and_existing_language_capabilities(tmp_path):
    manager = ResourceManager(tmp_path / "models", lambda _event: None)
    record = next(item for item in manager.list() if item.resourceId == HYMT2_7B_RESOURCE_ID)
    assert record.name == 'Hy-MT2 7B Q4_K_M'
    assert record.downloadBytes == 4_624_648_896
    assert manager.adapter_for(record.resourceId) == 'llama.cpp'
    assert manager.translation_gguf_path(record.resourceId).name == 'Hy-MT2-7B-Q4_K_M.gguf'
    assert 'zh-Hant' in manager.configuration(record.resourceId).targetLanguages

async def test_install_hymt2_leaves_xdg_dirs_untouched(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    spec, payloads = _tiny_hymt2()
    monkeypatch.setattr(resources_module, "HYMT2_1_8B_Q4_K_M", spec)
    xdg = tmp_path / "xdg-data"
    unrelated = xdg / "another-app" / "settings.json"
    unrelated.parent.mkdir(parents=True)
    unrelated.write_text("keep", encoding="utf-8")
    monkeypatch.setenv("XDG_DATA_HOME", str(xdg))

    manager = ResourceManager(tmp_path / "models", lambda _event: None)
    manager.models.fetcher = _fetcher(payloads)
    await manager.manage(HYMT2_RESOURCE_ID, "install")
    await manager.tasks[HYMT2_RESOURCE_ID]

    assert unrelated.read_text(encoding="utf-8") == "keep"


async def test_install_qwen_phases_progress_and_cleanup(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    spec, payloads = _tiny_qwen()
    monkeypatch.setattr(resources_module, "QWEN3_ASR_1_7B_HF", spec)

    model_root = tmp_path / "models"
    legacy_dirs = (
        "sherpa-onnx-streaming-zipformer-small-bilingual-zh-en-2023-02-16",
        "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17",
        "faster-whisper-small",
    )
    for name in legacy_dirs:
        path = model_root / name
        path.mkdir(parents=True)
        (path / "old.bin").write_bytes(b"old")
    (model_root / ".sherpa-zh-en-small.part").write_bytes(b"part")
    (model_root / ".sensevoice-small.part").write_bytes(b"part")
    (model_root / ".faster-whisper-small.corrupt").mkdir()
    (model_root / "user-own-model").mkdir()
    (model_root / "ollama").mkdir()
    xdg_data = tmp_path / "xdg-data"
    (xdg_data / "argos").mkdir(parents=True)
    monkeypatch.setenv("XDG_DATA_HOME", str(xdg_data))

    emitted = []
    manager = ResourceManager(model_root, emitted.append)
    manager.models.fetcher = _fetcher(payloads)

    initial = await manager.manage(QWEN_RESOURCE_ID, "install")
    assert initial.state == "running"
    assert initial.cancellable is True
    assert initial.phase == "download"
    await manager.tasks[QWEN_RESOURCE_ID]

    assert manager.is_installed(QWEN_RESOURCE_ID) is True
    final = manager.record(QWEN_RESOURCE_ID)
    assert final.installed is True
    assert final.state == "idle"
    assert final.errorCode is None
    assert (manager.qwen_path / "config.json").is_file()
    assert manager.qwen_path == model_root / QWEN_RESOURCE_ID

    phases = [event.resource.phase for event in emitted]
    assert "download" in phases
    assert phases.index("verify") < phases.index("install")
    progresses = [
        event.resource.progress
        for event in emitted
        if event.resource.progress is not None
    ]
    assert progresses == sorted(progresses)
    assert progresses[-1] == 1.0

    for name in legacy_dirs:
        assert not (model_root / name).exists()
    assert not (model_root / ".sherpa-zh-en-small.part").exists()
    assert not (model_root / ".sensevoice-small.part").exists()
    assert not (model_root / ".faster-whisper-small.corrupt").exists()
    assert (model_root / "user-own-model").is_dir()
    assert (model_root / "ollama").is_dir()
    assert xdg_data.exists()


async def test_failed_install_skips_cleanup(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    spec, payloads = _tiny_qwen()
    victim = spec.files[0]
    original = payloads[spec.url_for(victim)]
    payloads[spec.url_for(victim)] = b"X" * victim.size  # Same size, different digest: isolates the checksum check from the size check.
    monkeypatch.setattr(resources_module, "QWEN3_ASR_1_7B_HF", spec)

    model_root = tmp_path / "models"
    legacy = model_root / "faster-whisper-small"
    legacy.mkdir(parents=True)
    (legacy / "model.bin").write_bytes(b"m")

    emitted = []
    manager = ResourceManager(model_root, emitted.append)
    manager.models.fetcher = _fetcher(payloads)

    await manager.manage(QWEN_RESOURCE_ID, "install")
    await manager.tasks[QWEN_RESOURCE_ID]

    record = manager.record(QWEN_RESOURCE_ID)
    assert record.state == "failed"
    assert record.errorCode == "integrityCheckFailed"
    assert legacy.exists()
    assert manager.is_installed(QWEN_RESOURCE_ID) is False

    payloads[spec.url_for(victim)] = original
    retry = await manager.manage(QWEN_RESOURCE_ID, "install")
    assert retry.state == "running"
    await manager.tasks[QWEN_RESOURCE_ID]
    assert manager.record(QWEN_RESOURCE_ID).installed is True
    assert not legacy.exists()


async def test_install_hymt2_preserves_argos_xdg_and_other_models(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    spec, payloads = _tiny_hymt2()
    monkeypatch.setattr(resources_module, "HYMT2_1_8B_Q4_K_M", spec)

    xdg_paths = (tmp_path / "xdg-data", tmp_path / "xdg-config", tmp_path / "xdg-cache")
    for path in xdg_paths:
        (path / "argos").mkdir(parents=True)
        (path / "argos" / "index").write_text("x", encoding="utf-8")
    monkeypatch.setenv("XDG_DATA_HOME", str(xdg_paths[0]))
    monkeypatch.setenv("XDG_CONFIG_HOME", str(xdg_paths[1]))
    monkeypatch.setenv("XDG_CACHE_HOME", str(xdg_paths[2]))

    model_root = tmp_path / "models"
    legacy = model_root / "faster-whisper-small"
    legacy.mkdir(parents=True)
    (model_root / "user-own-model").mkdir()
    (model_root / "ollama").mkdir()

    emitted = []
    manager = ResourceManager(model_root, emitted.append)
    manager.models.fetcher = _fetcher(payloads)

    await manager.manage(HYMT2_RESOURCE_ID, "install")
    await manager.tasks[HYMT2_RESOURCE_ID]

    assert manager.is_installed(HYMT2_RESOURCE_ID) is True
    assert manager.hymt2_gguf_path().is_file()
    for path in xdg_paths:
        assert (path / "argos" / "index").read_text(encoding="utf-8") == "x"
    assert legacy.is_dir()
    assert (model_root / "user-own-model").is_dir()
    assert (model_root / "ollama").is_dir()


async def test_manage_unknown_id_raises_not_found(tmp_path: Path) -> None:
    manager = ResourceManager(tmp_path / "models", lambda _event: None)
    with pytest.raises(ResourceActionError) as excinfo:
        await manager.manage("does-not-exist", "install")
    assert excinfo.value.code == "resourceNotFound"


async def test_cancel_failed_download_dismisses_task_and_keeps_resume_cache(tmp_path: Path, monkeypatch) -> None:
    spec, _ = _tiny_qwen()
    monkeypatch.setattr(resources_module, "QWEN3_ASR_1_7B_HF", spec)
    manager = ResourceManager(tmp_path / "models", lambda _event: None)
    cache = manager.model_root / ".downloads" / "saved" / "chunk-000000.part"
    cache.parent.mkdir(parents=True)
    cache.write_bytes(b"saved bytes")

    def fail(*_args) -> None:
        raise ConnectionError("connection interrupted")

    manager.models.fetcher = fail
    await manager.manage(QWEN_RESOURCE_ID, "install")
    await manager.tasks[QWEN_RESOURCE_ID]
    assert manager.record(QWEN_RESOURCE_ID).state == "failed"
    dismissed = await manager.manage(QWEN_RESOURCE_ID, "cancel")
    assert dismissed.state == "idle"
    assert QWEN_RESOURCE_ID not in manager.operations
    assert cache.read_bytes() == b"saved bytes"


async def test_busy_and_cancel_guards(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    spec, payloads = _tiny_qwen()
    monkeypatch.setattr(resources_module, "QWEN3_ASR_1_7B_HF", spec)

    model_root = tmp_path / "models"
    started = threading.Event()
    release = threading.Event()
    inner = _fetcher(payloads)

    def slow_fetch(url: str, destination: Path, progress) -> None:
        started.set()
        assert release.wait(10)
        inner(url, destination, progress)

    emitted = []
    manager = ResourceManager(model_root, emitted.append)
    manager.models.fetcher = slow_fetch

    with pytest.raises(ResourceActionError) as excinfo:
        await manager.manage(QWEN_RESOURCE_ID, "cancel")
    assert excinfo.value.code == "resourceBusy"
    assert excinfo.value.details == {"reason": "operationNotCancellable"}

    await manager.manage(QWEN_RESOURCE_ID, "install")
    assert await asyncio.to_thread(started.wait, 10)

    with pytest.raises(ResourceActionError) as excinfo:
        await manager.manage(QWEN_RESOURCE_ID, "install")
    assert excinfo.value.code == "resourceBusy"

    cancelling = await manager.manage(QWEN_RESOURCE_ID, "cancel")
    assert cancelling.state == "cancelling"
    release.set()
    await manager.tasks[QWEN_RESOURCE_ID]

    assert manager.is_installed(QWEN_RESOURCE_ID) is False
    assert QWEN_RESOURCE_ID not in manager.operations
    assert not model_root.exists() or not any(model_root.iterdir())

    manager.models.fetcher = _fetcher(payloads)
    retry = await manager.manage(QWEN_RESOURCE_ID, "install")
    assert retry.state == "running"
    await manager.tasks[QWEN_RESOURCE_ID]
    assert manager.is_installed(QWEN_RESOURCE_ID) is True


async def test_remove_installed_resource(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    spec, _payloads = _tiny_hymt2()
    monkeypatch.setattr(resources_module, "HYMT2_1_8B_Q4_K_M", spec)

    model_root = tmp_path / "models"
    target = model_root / HYMT2_RESOURCE_ID
    target.mkdir(parents=True)
    (target / "Hy-MT2-1.8B-Q4_K_M.gguf").write_bytes(b"GGUF-TEST" * 8)

    manager = ResourceManager(model_root, lambda _event: None)
    assert manager.is_installed(HYMT2_RESOURCE_ID) is True

    record = await manager.manage(HYMT2_RESOURCE_ID, "remove")
    assert record.state == "running"
    await manager.tasks[HYMT2_RESOURCE_ID]

    assert manager.is_installed(HYMT2_RESOURCE_ID) is False
    assert not target.exists()
    assert manager.record(HYMT2_RESOURCE_ID).installedBytes == 0


@pytest.mark.parametrize("resource_id", (OCR_RESOURCE_ID, INPAINT_RESOURCE_ID, COMIC_DETECTOR_ID))
def test_resource_listing_preserves_backend_owned_visual_download_staging(tmp_path, resource_id):
    staging = tmp_path / f".{resource_id}-abcdefgh"
    staging.mkdir()
    partial = staging / "weights.part"
    partial.write_bytes(b"active-download")
    manager = ResourceManager(tmp_path, lambda _: None)
    assert any(record.resourceId == resource_id for record in manager.list())
    assert partial.read_bytes() == b"active-download"
