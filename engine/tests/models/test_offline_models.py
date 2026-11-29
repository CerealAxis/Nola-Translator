"""Offline imports trust pinned manifests, not user-supplied package metadata."""
from dataclasses import replace
from hashlib import sha256
from io import BytesIO
import json
import sys
from types import SimpleNamespace

import pytest

from nola_translator_engine import offline_models as offline
from nola_translator_engine.models.manager import FileEntry, ModelSpec


@pytest.fixture
def sample(tmp_path, monkeypatch):
    files = {"model.gguf": b"weights", "chat_template.jinja": b"template"}
    spec = ModelSpec("sample", "sample", "owner/sample", "revision", tuple(
        FileEntry(name, len(data), sha256(data).hexdigest()) for name, data in files.items()))
    monkeypatch.setattr(offline, "catalog_specs", lambda: {spec.model_id: spec})
    source = tmp_path / "source"
    source.mkdir()
    for name, data in files.items():
        (source / name).write_bytes(data)
    return spec, source, tmp_path / "installed"


def test_install_copies_and_preserves_existing_on_corruption(sample):
    _, source, root = sample
    offline.install(source, root)
    assert (root / "sample/model.gguf").read_bytes() == b"weights"
    (source / "model.gguf").write_bytes(b"corrupt")
    with pytest.raises(offline.OfflineError):
        offline.install(source, root)
    assert (root / "sample/model.gguf").read_bytes() == b"weights"


@pytest.mark.parametrize('variant, host', [('huggingface', 'huggingface.co'), ('hf-mirror', 'hf-mirror.com'),
                                           ('modelscope', 'www.modelscope.cn')])
def test_exported_model_folder_can_be_imported(sample, tmp_path, monkeypatch, capsys, variant, host):
    spec, source, root = sample
    if variant == 'modelscope':
        spec = replace(spec, modelscope_repo=spec.repo, modelscope_revision='a' * 40, modelscope_files=spec.files)
        monkeypatch.setattr(offline, 'catalog_specs', lambda: {spec.model_id: spec})
    def downloader(_manager, _network):
        class Download:
            def download(self, url, part, entry, progress):
                assert url.startswith(f"https://{host}/") and url.endswith(f"/{entry.path}")
                part.write_bytes((source / entry.path).read_bytes())
                progress(entry.size, entry.size)
        return Download()
    monkeypatch.setattr(offline.ModelManager, "_downloader_for", downloader)
    destination = tmp_path / "export.partial"
    result = offline.prepare([spec.model_id], root, destination,
                             network=offline.NetworkSettings(useHuggingFaceMirror=variant == 'huggingface'),
                             model_source=variant, export_model=True)
    assert result["compatible"]
    assert not (root / spec.directory).exists()
    manifest = json.loads((destination / "models" / spec.directory / "model-manifest.json").read_text())
    assert manifest["source"] == variant
    assert offline.inspect(destination / "models" / spec.directory, root)["compatible"]
    from nola_translator_engine import local_models
    monkeypatch.setattr(local_models, 'inspect_local', lambda *_: pytest.fail('An app export should not need a loader'))
    request = {"operation": "install", "localImport": True,
               "source": str(destination / "models"), "modelRoot": str(root)}
    monkeypatch.setattr(sys, 'stdin', SimpleNamespace(buffer=BytesIO(json.dumps(request).encode())))
    offline.main()
    assert json.loads(capsys.readouterr().out.splitlines()[-1])["result"]["compatible"]
    assert (root / spec.directory / "model.gguf").read_bytes() == b"weights"
