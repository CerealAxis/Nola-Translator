"""ModelManager download, verification, atomic swap, and cancellation (fake fetcher, no network)."""

from hashlib import sha256
from dataclasses import replace
from pathlib import Path
import subprocess
from types import SimpleNamespace

import pytest

from nola_translator_engine.models.catalog import (
    HYMT2_1_8B_Q4_K_M,
    QWEN3_ASR_0_6B_HF,
    QWEN3_ASR_1_7B_HF,
)
from nola_translator_engine.models.manager import (
    FileEntry,
    ModelDiskSpaceError,
    ModelIntegrityError,
    ModelManager,
    ModelStorageError,
    ModelSpec,
)
from nola_translator_engine.protocol import NetworkSettings


class _Cancelled(RuntimeError):
    """Stands in for the cancellation the resource layer raises from a progress callback."""


def _entry(path: str, data: bytes) -> FileEntry:
    return FileEntry(path, len(data), sha256(data).hexdigest())


@pytest.mark.parametrize("path", ["a\\..\\..\\x", "C:\\x", "\\x", "../x"])
def test_file_entry_rejects_paths_outside_model_directory(path: str) -> None:
    with pytest.raises(ModelStorageError):
        FileEntry(path, 1, "0" * 64)


def test_file_entry_allows_nested_snapshot_paths() -> None:
    assert FileEntry("a/b", 1, "0" * 64).path == "a/b"


def test_model_manager_installs_nested_snapshot_paths(tmp_path: Path) -> None:
    payload = b"nested model file"
    spec = ModelSpec(
        model_id="nested-test", directory="nested-test", repo="test/nested",
        revision="pinned-test-revision", files=(_entry("onnx/model.onnx", payload),),
    )
    target = ModelManager(tmp_path, _fetcher({spec.url_for(spec.files[0]): payload})).ensure(spec)
    assert (target / "onnx" / "model.onnx").read_bytes() == payload


def _snapshot_spec() -> tuple[ModelSpec, dict[str, bytes]]:
    payloads = {
        "config.json": b'{"model_type": "qwen3_asr"}',
        "model.bin": bytes(range(256)) * 4,
        "tokens.txt": "a\nb\nc\n".encode("utf-8"),
    }
    spec = ModelSpec(
        model_id="qwen3-asr-1.7b-hf",
        directory="qwen3-asr-1.7b-hf",
        repo="Qwen/Qwen3-ASR-1.7B-hf",
        revision="pinned-test-revision",
        files=tuple(_entry(path, data) for path, data in payloads.items()),
    )
    urls = {spec.url_for(entry): payloads[entry.path] for entry in spec.files}
    return spec, urls


def _single_file_spec() -> tuple[ModelSpec, dict[str, bytes]]:
    data = b"GGUF" + b"\x00" * 512
    spec = ModelSpec(
        model_id="hy-mt2-1.8b-q4-k-m",
        directory="hy-mt2-1.8b-q4-k-m",
        repo="tencent/Hy-MT2-1.8B-GGUF",
        revision="pinned-test-revision",
        files=(_entry("Hy-MT2-1.8B-Q4_K_M.gguf", data),),
    )
    return spec, {spec.url_for(spec.files[0]): data}


def _fetcher(payloads: dict[str, bytes]):
    """Fake fetcher serving known bytes per URL, written in two chunks to drive cumulative progress."""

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


def _leftovers(models_root: Path) -> list[Path]:
    if not models_root.exists():
        return []
    return list(models_root.iterdir())


def _modelscope_spec() -> ModelSpec:
    spec, _ = _snapshot_spec()
    return replace(
        spec, modelscope_repo="test/model", modelscope_revision="a" * 40,
        modelscope_files=(_entry("config.json", b"modelscope configuration"),
                         _entry("model.bin", b"modelscope weights")),
    )


def test_modelscope_install_uses_own_manifest_and_remains_installed(tmp_path: Path) -> None:
    spec = _modelscope_spec()
    payloads = {
        spec.url_for(entry, source="modelscope"): data
        for entry, data in zip(spec.modelscope_files,
                               (b"modelscope configuration", b"modelscope weights"))
    }
    manager = ModelManager(tmp_path, _fetcher(payloads))
    progress = []
    target = manager.ensure(spec, lambda current, total: progress.append((current, total)),
                            source="modelscope")
    assert (target / "config.json").read_bytes() == b"modelscope configuration"
    assert manager.is_installed(spec)
    assert progress[-1] == (sum(f.size for f in spec.modelscope_files),) * 2
    # An already installed alternate snapshot must survive startup and repeated install requests.
    assert ModelManager(tmp_path, _fetcher({})).ensure(spec) == target


def test_modelscope_rejects_same_size_corruption_without_replacing_install(tmp_path: Path) -> None:
    spec = _modelscope_spec()
    original, payloads = _snapshot_spec()
    manager = ModelManager(tmp_path, _fetcher(payloads))
    target = manager.ensure(original)
    # Force a reinstall while preserving the existing directory for rollback.
    (target / "tokens.txt").unlink()
    manager.fetcher = _fetcher({
        spec.url_for(entry, source="modelscope"): b"x" * entry.size
        for entry in spec.modelscope_files
    })
    with pytest.raises(ModelIntegrityError, match="摘要"):
        manager.ensure(spec, source="modelscope")
    assert (target / "config.json").read_bytes() == payloads[original.url_for(original.files[0])]


def test_modelscope_requires_a_complete_pinned_manifest(tmp_path: Path) -> None:
    spec, _ = _snapshot_spec()
    for incomplete in (
        replace(spec, modelscope_repo="test/model"),
        replace(_modelscope_spec(), modelscope_revision="master"),
        replace(_modelscope_spec(), modelscope_files=(FileEntry("model.bin", 3),)),
    ):
        with pytest.raises(ValueError, match="modelscopeSourceUnavailable"):
            ModelManager(tmp_path, _fetcher({})).ensure(incomplete, source="modelscope")


def test_catalog_modelscope_manifests_are_independently_pinned() -> None:
    from nola_translator_engine.models import catalog

    specs = [value for value in vars(catalog).values()
             if isinstance(value, ModelSpec) and value.modelscope_repo]
    assert len(specs) == 18
    for spec in specs:
        assert len(spec.modelscope_revision) == 40
        assert spec.modelscope_files
        assert {f.path for f in spec.modelscope_files} == {f.path for f in spec.files}
        for entry in spec.modelscope_files:
            assert entry.size > 0
            assert entry.sha256 and len(entry.sha256) == 64
            url = spec.url_for(entry, source="modelscope")
            if entry.repo:
                assert f"/{entry.repo}/resolve/{entry.revision}/" in url
            else:
                assert f"/resolve/{spec.modelscope_revision}/" in url


def test_catalog_pins_pinned_values() -> None:
    assert QWEN3_ASR_1_7B_HF.model_id == "qwen3-asr-1.7b-hf"
    assert QWEN3_ASR_1_7B_HF.revision == "bcd2b5b7f32b480ab5790554cfa8347f246a14f3"
    assert len(QWEN3_ASR_1_7B_HF.files) == 9
    assert QWEN3_ASR_1_7B_HF.total_bytes == 4_087_646_324
    model = next(f for f in QWEN3_ASR_1_7B_HF.files if f.path == "model.safetensors")
    assert model.size == 4_076_193_080
    assert model.sha256 == (
        "2db53c7d81bd9b8cbc6a074e89be2c968a0d373fb4ee68bb1b1e14f7042dfee1"
    )
    first = QWEN3_ASR_1_7B_HF.files[0]
    assert QWEN3_ASR_1_7B_HF.url_for(first) == (
        "https://huggingface.co/Qwen/Qwen3-ASR-1.7B-hf/resolve/"
        "bcd2b5b7f32b480ab5790554cfa8347f246a14f3/.gitattributes"
    )

    assert HYMT2_1_8B_Q4_K_M.model_id == "hy-mt2-1.8b-q4-k-m"
    assert HYMT2_1_8B_Q4_K_M.revision == "a0c709d9fac510f2c807aa3af52872340dc37a4a"
    assert len(HYMT2_1_8B_Q4_K_M.files) == 1
    gguf = HYMT2_1_8B_Q4_K_M.files[0]
    assert gguf.path == "Hy-MT2-1.8B-Q4_K_M.gguf"
    assert gguf.size == 1_133_080_448
    assert gguf.sha256 == (
        "dc5f44fcf1fa496ee7ad725982c0c8c553a4de00259b53af84c4b89fb0c06699"
    )
    assert HYMT2_1_8B_Q4_K_M.url_for(gguf) == (
        "https://huggingface.co/tencent/Hy-MT2-1.8B-GGUF/resolve/"
        "a0c709d9fac510f2c807aa3af52872340dc37a4a/Hy-MT2-1.8B-Q4_K_M.gguf"
    )


def test_catalog_pins_qwen3_asr_0_6b() -> None:
    # Must pin the -hf repo: the thinker-layout weights in Qwen/Qwen3-ASR-0.6B cannot be loaded at all.
    assert QWEN3_ASR_0_6B_HF.model_id == "qwen3-asr-0.6b-hf"
    assert QWEN3_ASR_0_6B_HF.repo == "Qwen/Qwen3-ASR-0.6B-hf"
    assert QWEN3_ASR_0_6B_HF.revision == "7f1569a48a89f3e3f4dc3a5c9d28bddd903bc76c"
    assert len(QWEN3_ASR_0_6B_HF.files) == 9
    assert QWEN3_ASR_0_6B_HF.total_bytes == 1_576_381_331
    weights = next(f for f in QWEN3_ASR_0_6B_HF.files if f.path == "model.safetensors")
    assert weights.size == 1_564_928_088
    assert weights.sha256 == (
        "d3f212dd20abecd315d830bc54ae3865e56ebfc3276484e57b771288ba27fd35"
    )
    processor = next(f for f in QWEN3_ASR_0_6B_HF.files if f.path == "processor_config.json")
    assert processor.sha256 == "bc0b230081b44e629dd5b9045b78495615c1831b4b9f4cffe97bd37e82a6156a"
    tokenizer_config = next(f for f in QWEN3_ASR_0_6B_HF.files if f.path == "tokenizer_config.json")
    assert tokenizer_config.sha256 == "945e980986de2ca7768f3326bfdbb4fbea3406f972b8ae0be233089f2b253c11"
    first = QWEN3_ASR_0_6B_HF.files[0]
    assert QWEN3_ASR_0_6B_HF.url_for(first) == (
        "https://huggingface.co/Qwen/Qwen3-ASR-0.6B-hf/resolve/"
        "7f1569a48a89f3e3f4dc3a5c9d28bddd903bc76c/.gitattributes"
    )


def test_snapshot_install_success(tmp_path: Path) -> None:
    spec, payloads = _snapshot_spec()
    manager = ModelManager(tmp_path / "models", fetcher=_fetcher(payloads))
    progress: list[tuple[int, int]] = []
    phases: list[str] = []

    target = manager.ensure(
        spec,
        lambda current, total: progress.append((current, total)),
        phases.append,
    )

    assert target == tmp_path / "models" / "qwen3-asr-1.7b-hf"
    assert manager.is_installed(spec) is True
    for entry in spec.files:
        assert (target / entry.path).read_bytes() == payloads[spec.url_for(entry)]
    currents = [current for current, _ in progress]
    assert currents == sorted(currents)
    assert {total for _, total in progress} == {spec.total_bytes}
    assert progress[-1] == (spec.total_bytes, spec.total_bytes)
    assert phases == ["download", "verify", "install"]
    assert [p.name for p in _leftovers(tmp_path / "models")] == ["qwen3-asr-1.7b-hf"]
    assert not any(p.name.endswith(".part") for p in target.rglob("*"))


def test_automatic_hugging_face_mirror_falls_back_to_official(tmp_path: Path) -> None:
    spec, payloads = _snapshot_spec()
    requests: list[str] = []

    def fetch(url: str, destination: Path, progress) -> None:
        requests.append(url)
        if "hf-mirror.com" in url:
            raise OSError("mirror unavailable")
        data = payloads[url]
        destination.write_bytes(data)
        progress(len(data), len(data))

    manager = ModelManager(tmp_path / "models", fetcher=fetch)
    target = manager.ensure(spec, network=NetworkSettings(useHuggingFaceMirror=True))

    assert manager.is_installed(spec)
    for entry in spec.files:
        assert requests.count(spec.url_for(entry)) == 1
        assert requests.count(spec.url_for(entry, NetworkSettings(useHuggingFaceMirror=True))) == 1
        assert (target / entry.path).read_bytes() == payloads[spec.url_for(entry)]


@pytest.mark.parametrize("source", ["huggingface", "hf-mirror"])
def test_explicit_model_card_source_overrides_automatic_mirror(tmp_path: Path, source: str) -> None:
    spec, official_payloads = _snapshot_spec()
    network = NetworkSettings(useHuggingFaceMirror=True)
    payloads = {spec.url_for(entry, network, source): official_payloads[spec.url_for(entry)] for entry in spec.files}
    requests: list[str] = []

    def fetch(url: str, destination: Path, progress) -> None:
        requests.append(url)
        destination.write_bytes(payloads[url])
        progress(len(payloads[url]), len(payloads[url]))

    manager = ModelManager(tmp_path / "models", fetcher=fetch)
    manager.ensure(spec, network=network, source=source)

    expected = [spec.url_for(entry, network, source) for entry in spec.files]
    assert requests == expected
    expected_host = "huggingface.co" if source == "huggingface" else "hf-mirror.com"
    assert all(expected_host in url for url in requests)


def test_incomplete_existing_model_is_not_installed(tmp_path: Path) -> None:
    spec, payloads = _snapshot_spec()
    target = tmp_path / "models" / spec.directory
    target.mkdir(parents=True)
    for entry in spec.files:
        (target / entry.path).write_bytes(payloads[spec.url_for(entry)])
    (target / spec.files[1].path).write_bytes(b"wrong size")
    assert ModelManager(tmp_path / "models").is_installed(spec) is False


def test_manifest_supplement_keeps_existing_weights_and_downloads_only_missing_file(tmp_path: Path) -> None:
    from dataclasses import replace

    original, original_payloads = _snapshot_spec()
    manager = ModelManager(tmp_path / "models", _fetcher(original_payloads))
    target = manager.ensure(original)
    extra = FileEntry("vision.mmproj.gguf", 9, sha256(b"projector").hexdigest())
    expanded = replace(original, files=(*original.files, extra))
    requested = []

    def fetch(url, destination, progress):
        requested.append(url)
        destination.write_bytes(b"projector")
        progress(extra.size, extra.size)

    manager.fetcher = fetch
    assert manager.ensure(expanded) == target
    assert requested == [expanded.url_for(extra)]
    assert (target / original.files[0].path).read_bytes() == original_payloads[original.url_for(original.files[0])]
    assert (target / extra.path).read_bytes() == b"projector"
    assert manager.is_installed(expanded)


def test_injected_fetcher_disk_preflight_uses_only_pending_bytes(tmp_path: Path, monkeypatch) -> None:
    import nola_translator_engine.models.manager as manager_module

    spec, _ = _snapshot_spec()
    fetched = []

    def fetch(url, destination, progress):
        fetched.append(url)

    monkeypatch.setattr(
        manager_module.shutil,
        "disk_usage",
        lambda _path: SimpleNamespace(free=spec.total_bytes - 1),
    )
    models = tmp_path / "models"
    with pytest.raises(ModelDiskSpaceError) as caught:
        ModelManager(models, fetcher=fetch).ensure(spec)

    assert caught.value.code == "diskSpaceInsufficient"
    assert caught.value.required_bytes == spec.total_bytes
    assert caught.value.available_bytes == spec.total_bytes - 1
    assert caught.value.location == "模型存储盘"
    assert str(caught.value) == (
        f"模型磁盘空间不足：模型存储盘本次操作尚需 {spec.total_bytes} 字节，"
        f"可用 {spec.total_bytes - 1} 字节"
    )
    assert fetched == []
    assert _leftovers(models) == []


def test_internal_downloader_same_volume_reserves_pending_plus_largest_file(tmp_path: Path, monkeypatch) -> None:
    import nola_translator_engine.models.manager as manager_module

    spec, _ = _snapshot_spec()
    models = tmp_path / "models"
    models.mkdir()
    manager = ModelManager(models)
    required = spec.total_bytes + max(entry.size for entry in spec.files)
    monkeypatch.setattr(manager, "_same_volume", lambda _left, _right: True)
    monkeypatch.setattr(
        manager_module.shutil,
        "disk_usage",
        lambda _path: SimpleNamespace(free=required - 1),
    )

    with pytest.raises(ModelDiskSpaceError) as caught:
        manager._check_download_space(spec.files)

    assert caught.value.required_bytes == required
    assert caught.value.location == "模型存储盘"


def test_internal_downloader_cross_volume_checks_cache_for_largest_file(tmp_path: Path, monkeypatch) -> None:
    import nola_translator_engine.models.manager as manager_module

    spec, _ = _snapshot_spec()
    models = tmp_path / "models"
    cache = tmp_path / "cache"
    models.mkdir()
    manager = ModelManager(models, cache_root=cache)
    largest = max(entry.size for entry in spec.files)
    monkeypatch.setattr(manager, "_same_volume", lambda _left, _right: False)

    def disk_usage(path):
        free = spec.total_bytes if Path(path) == manager.model_root else largest - 1
        return SimpleNamespace(free=free)

    monkeypatch.setattr(manager_module.shutil, "disk_usage", disk_usage)
    with pytest.raises(ModelDiskSpaceError) as caught:
        manager._check_download_space(spec.files)

    assert caught.value.required_bytes == largest
    assert caught.value.available_bytes == largest - 1
    assert caught.value.location == "下载缓存盘"


def test_disk_preflight_counts_only_missing_manifest_files(tmp_path: Path, monkeypatch) -> None:
    import nola_translator_engine.models.manager as manager_module

    original, payloads = _snapshot_spec()
    manager = ModelManager(tmp_path / "models", _fetcher(payloads))
    target = manager.ensure(original)
    extra_data = b"projector"
    extra = _entry("vision.mmproj.gguf", extra_data)
    expanded = replace(original, files=(*original.files, extra))

    monkeypatch.setattr(
        manager_module.shutil,
        "disk_usage",
        lambda _path: SimpleNamespace(free=extra.size),
    )
    manager.fetcher = _fetcher({expanded.url_for(extra): extra_data})

    assert manager.ensure(expanded) == target
    assert (target / extra.path).read_bytes() == extra_data


def test_sha256_mismatch_rejected_without_target(tmp_path: Path) -> None:
    spec, payloads = _snapshot_spec()
    victim = spec.files[1]
    payloads[spec.url_for(victim)] = b"\x00" * victim.size  # Same size, different content: isolates the checksum check from the size check.
    manager = ModelManager(tmp_path / "models", fetcher=_fetcher(payloads))

    with pytest.raises(ModelIntegrityError):
        manager.ensure(spec)

    assert manager.is_installed(spec) is False
    assert _leftovers(tmp_path / "models") == []


def test_atomic_replace_removes_old_target_after_success(tmp_path: Path) -> None:
    spec, payloads = _snapshot_spec()
    models = tmp_path / "models"
    target = models / spec.directory
    target.mkdir(parents=True)
    (target / "stale.bin").write_bytes(b"stale")
    corrupt = models / f".{spec.directory}.corrupt"
    corrupt.mkdir()
    (corrupt / "old-marker").write_text("old", encoding="utf-8")

    manager = ModelManager(models, fetcher=_fetcher(payloads))
    installed = manager.ensure(spec)

    assert installed == target
    assert manager.is_installed(spec) is True
    assert not (target / "stale.bin").exists()
    assert (target / "config.json").is_file()
    assert not corrupt.exists()


def test_failed_atomic_swap_restores_existing_target(tmp_path, monkeypatch):
    import os
    spec, payloads = _snapshot_spec()
    models = tmp_path / 'models'
    target = models / spec.directory
    target.mkdir(parents=True)
    (target / 'stale.bin').write_bytes(b'original')
    replace = os.replace
    def fail_install(source, destination):
        if Path(destination) == target and Path(source).name != f'.{spec.directory}.corrupt':
            raise OSError('swap failed')
        return replace(source, destination)
    monkeypatch.setattr(os, 'replace', fail_install)
    with pytest.raises(OSError, match='swap failed'):
        ModelManager(models, fetcher=_fetcher(payloads)).ensure(spec)
    assert (target / 'stale.bin').read_bytes() == b'original'
    assert list(models.iterdir()) == [target]


def test_startup_cleanup_removes_only_known_model_temps_and_recovers_backup(tmp_path):
    spec, _ = _snapshot_spec()
    models = tmp_path / 'models'
    models.mkdir()
    stale = models / f'.{spec.directory}-abcdefgh'
    stale.mkdir(); (stale / 'partial.bin').write_bytes(b'partial')
    unknown = models / '.user-private-abcdefgh'
    unknown.mkdir(); (unknown / 'keep.bin').write_bytes(b'user')
    backup = models / f'.{spec.directory}.corrupt'
    backup.mkdir(); (backup / 'original.bin').write_bytes(b'original')
    manager = ModelManager(models)
    manager.cleanup_stale([spec])
    assert not stale.exists()
    assert (unknown / 'keep.bin').read_bytes() == b'user'
    assert (models / spec.directory / 'original.bin').read_bytes() == b'original'


def test_remove_retired_directory_removes_only_the_exact_owned_directory(tmp_path):
    models = tmp_path / "models"
    retired = models / "m2m100-418m"
    similarly_named = models / "m2m100-418m-backup"
    retired.mkdir(parents=True)
    similarly_named.mkdir()
    (retired / "model.bin").write_bytes(b"old")
    (similarly_named / "model.bin").write_bytes(b"keep")

    assert ModelManager(models).remove_retired_directory("m2m100-418m") is True
    assert not retired.exists()
    assert (similarly_named / "model.bin").read_bytes() == b"keep"
    assert ModelManager(models).remove_retired_directory("m2m100-418m") is False


def test_remove_retired_directory_refuses_a_directory_link(tmp_path):
    models = tmp_path / "models"
    models.mkdir()
    external = tmp_path / "external"
    external.mkdir()
    (external / "model.bin").write_bytes(b"keep")
    linked = models / "m2m100-418m"
    try:
        linked.symlink_to(external, target_is_directory=True)
    except OSError:
        result = subprocess.run(
            ["cmd", "/c", "mklink", "/J", str(linked), str(external)],
            capture_output=True,
        )
        if result.returncode:
            pytest.skip("directory links are unavailable")

    try:
        with pytest.raises(ModelStorageError):
            ModelManager(models).remove_retired_directory("m2m100-418m")
        assert (external / "model.bin").read_bytes() == b"keep"
    finally:
        linked.unlink() if linked.is_symlink() else linked.rmdir()


def test_supplement_root_file_upgrades_complete_older_manifest_without_download(tmp_path):
    legacy = _entry("weights.bin", b"old weights")
    contents = b'{"eos_token_id":2}'
    added = _entry("generation_config.json", contents)
    spec = ModelSpec("upgraded", "upgraded", "owner/model", "revision", (legacy, added))
    target = tmp_path / "models" / spec.directory
    target.mkdir(parents=True)
    (target / legacy.path).write_bytes(b"old weights")
    manager = ModelManager(tmp_path / "models")

    assert manager.supplement_root_file(spec, added, contents) is True
    assert (target / added.path).read_bytes() == contents
    assert manager.is_installed(spec) is True
    assert manager.supplement_root_file(spec, added, b"wrong") is False


def test_supplement_root_file_leaves_incomplete_legacy_directory_untouched(tmp_path):
    legacy = _entry("weights.bin", b"old weights")
    added = _entry("generation_config.json", b"config")
    spec = ModelSpec("upgraded", "upgraded", "owner/model", "revision", (legacy, added))
    target = tmp_path / "models" / spec.directory
    target.mkdir(parents=True)

    assert ModelManager(tmp_path / "models").supplement_root_file(spec, added, b"config") is False
    assert not (target / added.path).exists()


def test_supplement_root_file_rejects_unpinned_contents(tmp_path):
    legacy = _entry("weights.bin", b"old weights")
    added = _entry("generation_config.json", b"config")
    spec = ModelSpec("upgraded", "upgraded", "owner/model", "revision", (legacy, added))
    target = tmp_path / "models" / spec.directory
    target.mkdir(parents=True)
    (target / legacy.path).write_bytes(b"old weights")

    with pytest.raises(ModelIntegrityError):
        ModelManager(tmp_path / "models").supplement_root_file(spec, added, b"wrong")

    assert not (target / added.path).exists()


def test_cancel_mid_download_cleans_temp(tmp_path: Path) -> None:
    spec, payloads = _snapshot_spec()
    manager = ModelManager(tmp_path / "models", fetcher=_fetcher(payloads))
    calls = {"count": 0}

    def progress(_current: int, _total: int) -> None:
        calls["count"] += 1
        if calls["count"] >= 3:
            raise _Cancelled()

    with pytest.raises(_Cancelled):
        manager.ensure(spec, progress)

    assert manager.is_installed(spec) is False
    assert _leftovers(tmp_path / "models") == []


def test_cancel_during_verification_cleans_download_without_replacing_model(tmp_path):
    spec, payloads = _snapshot_spec()
    phase = ''
    def on_phase(value):
        nonlocal phase
        phase = value
    def progress(current, total):
        if phase == 'verify':
            raise _Cancelled()
    models = tmp_path / 'models'
    with pytest.raises(_Cancelled):
        ModelManager(models, fetcher=_fetcher(payloads)).ensure(spec, progress, on_phase)
    assert _leftovers(models) == []


def test_single_file_gguf_install_success(tmp_path: Path) -> None:
    spec, payloads = _single_file_spec()
    manager = ModelManager(tmp_path / "models", fetcher=_fetcher(payloads))
    progress: list[tuple[int, int]] = []
    phases: list[str] = []

    installed = manager.ensure(
        spec,
        lambda current, total: progress.append((current, total)),
        phases.append,
    )

    gguf = installed / "Hy-MT2-1.8B-Q4_K_M.gguf"
    assert gguf.is_file()
    assert gguf.read_bytes() == payloads[spec.url_for(spec.files[0])]
    assert manager.is_installed(spec) is True
    assert progress[-1] == (spec.total_bytes, spec.total_bytes)
    assert phases == ["download", "verify", "install"]
    assert [p.name for p in _leftovers(tmp_path / "models")] == ["hy-mt2-1.8b-q4-k-m"]


def test_single_file_wrong_size_rejected(tmp_path: Path) -> None:
    data = b"GGUF" + b"\x00" * 100
    entry = FileEntry("Hy-MT2-1.8B-Q4_K_M.gguf", len(data) + 42, sha256(data).hexdigest())
    spec = ModelSpec(
        model_id="hy-mt2-1.8b-q4-k-m",
        directory="hy-mt2-1.8b-q4-k-m",
        repo="tencent/Hy-MT2-1.8B-GGUF",
        revision="pinned-test-revision",
        files=(entry,),
    )
    payloads = {spec.url_for(entry): data}
    manager = ModelManager(tmp_path / "models", fetcher=_fetcher(payloads))

    with pytest.raises(ModelIntegrityError):
        manager.ensure(spec)

    assert manager.is_installed(spec) is False
    assert _leftovers(tmp_path / "models") == []
