import base64
import json
from pathlib import Path
from types import SimpleNamespace

from nola_translator_engine import local_call, local_models
from nola_translator_engine.gateway_worker import PersistentSynthesizer
from nola_translator_engine.synthesis import piper_onnx


class FakePiperRuntime:
    instances = []

    def __init__(self, root: Path):
        self.root = Path(root)
        self.loaded = False
        self.unloaded = False
        self.calls = []
        self.__class__.instances.append(self)

    def load(self):
        self.loaded = True

    def voices(self):
        return ["speaker"]

    def synthesize_data_uri(self, text, **options):
        self.calls.append((text, options))
        return "data:audio/wav;base64," + base64.b64encode(b"RIFFtest").decode("ascii")

    def synthesize(self, text):
        self.calls.append((text, {}))
        return SimpleNamespace(chunks=[SimpleNamespace(pcm=b"\0\0")], sample_rate=22_050)

    def unload(self):
        self.unloaded = True


def compute():
    return SimpleNamespace(
        recognitionDevice="cpu", cpuThreads=2, precision="auto", quantization="auto",
    )


def resources(root: Path):
    return SimpleNamespace(
        model_path=lambda _model_id: root,
        adapter_for=lambda _model_id: "piper-onnx",
    )


def test_direct_call_loads_piper_and_forwards_voice_controls(monkeypatch, tmp_path):
    FakePiperRuntime.instances.clear()
    local_call._TTS_CACHE.clear()
    monkeypatch.setattr(piper_onnx, "PiperOnnxRuntime", FakePiperRuntime)
    request = {
        "resourceId": "tts-piper-onnx-test", "text": "Hello.",
        "conditioning": {"kind": "preset", "voiceId": "speaker"},
        "controls": {"speed": 1.25, "volume": 0.75},
    }

    assert local_call.synthesize(resources(tmp_path), {**request, "inspect": True}, compute()) == {
        "text": "", "voices": ["speaker"],
    }
    result = local_call.synthesize(resources(tmp_path), request, compute())

    assert result["audio"].startswith("data:audio/wav;base64,")
    assert result["voices"] == ["speaker"]
    assert len(FakePiperRuntime.instances) == 1
    assert FakePiperRuntime.instances[0].calls == [
        ("Hello.", {"voice": "speaker", "speed": 1.25, "volume": 0.75}),
    ]


def test_persistent_gateway_synthesizer_owns_piper_lifecycle(monkeypatch, tmp_path):
    FakePiperRuntime.instances.clear()
    monkeypatch.setattr(piper_onnx, "PiperOnnxRuntime", FakePiperRuntime)
    runtime = PersistentSynthesizer(resources(tmp_path), "tts-piper-onnx-test", compute())

    runtime.load()
    result = runtime.synthesize(
        "Hello.", conditioning={"kind": "preset", "voiceId": "speaker"},
        controls={"speed": 0.9, "volume": 0.5},
    )
    runtime.close()

    assert result["audio"].startswith("data:audio/wav;base64,")
    assert FakePiperRuntime.instances[0].calls == [
        ("Hello.", {"voice": "speaker", "speed": 0.9, "volume": 0.5}),
    ]
    assert FakePiperRuntime.instances[0].unloaded


def test_local_import_detects_and_probes_piper_sidecar(monkeypatch, tmp_path):
    voice = tmp_path / "en" / "en_US" / "voice"
    voice.mkdir(parents=True)
    model = voice / "en_US-test-medium.onnx"
    model.write_bytes(b"onnx")
    Path(f"{model}.json").write_text(json.dumps({
        "audio": {"sample_rate": 22_050},
        "espeak": {"voice": "en-us"},
        "language": {"code": "en_US", "family": "en"},
        "phoneme_id_map": {"_": [1]},
    }), encoding="utf-8")

    root, entry = local_models.inspect_local(tmp_path)
    assert root == tmp_path
    assert (entry.adapter_id, entry.slot) == ("piper-onnx", "synthesis")
    assert entry.name == "en_US-test-medium"
    assert "en" in entry.languages

    FakePiperRuntime.instances.clear()
    monkeypatch.setattr(piper_onnx, "PiperOnnxRuntime", FakePiperRuntime)
    assert local_models._probe_runtime(root, entry, entry.adapter_id) == ("piper-onnx", "synthesis")
    assert FakePiperRuntime.instances[0].unloaded
