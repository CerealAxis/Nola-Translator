import base64
import json
from pathlib import Path
from types import SimpleNamespace

from nola_translator_engine import local_call, local_models
from nola_translator_engine.gateway_worker import PersistentSynthesizer
from nola_translator_engine.synthesis import kokoro


class FakeKokoroRuntime:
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
        return ["af_heart"]

    def synthesize_data_uri(self, text, **options):
        self.calls.append((text, options))
        return "data:audio/wav;base64," + base64.b64encode(b"RIFFtest").decode("ascii")

    def synthesize(self, text):
        self.calls.append((text, {}))
        return SimpleNamespace(chunks=[SimpleNamespace(pcm=b"\0\0")], sample_rate=24_000)

    def unload(self):
        self.unloaded = True
        self.loaded = False


def _compute():
    return SimpleNamespace(
        recognitionDevice="cpu", cpuThreads=2, precision="auto", quantization="auto",
    )


def _resources(root: Path):
    return SimpleNamespace(
        model_path=lambda _model_id: root,
        adapter_for=lambda _model_id: "kokoro-onnx",
    )


def test_direct_call_forwards_kokoro_voice_language_and_controls(monkeypatch, tmp_path):
    FakeKokoroRuntime.instances.clear()
    local_call._TTS_CACHE.clear()
    monkeypatch.setattr(kokoro, "KokoroOnnxRuntime", FakeKokoroRuntime)
    request = {
        "resourceId": "tts-kokoro-onnx-q8-0", "text": "Hello.", "language": "en-GB",
        "conditioning": {"kind": "preset", "voiceId": "af_heart"},
        "controls": {"speed": 1.25, "volume": 0.75},
    }

    assert local_call.synthesize(_resources(tmp_path), {**request, "inspect": True}, _compute()) == {
        "text": "", "voices": ["af_heart"],
    }
    result = local_call.synthesize(_resources(tmp_path), request, _compute())

    assert result["audio"].startswith("data:audio/wav;base64,")
    assert result["voices"] == ["af_heart"]
    assert FakeKokoroRuntime.instances[0].calls == [("Hello.", {
        "voice": "af_heart", "language": "en-GB", "speed": 1.25, "volume": 0.75,
    })]


def test_persistent_gateway_owns_kokoro_lifecycle(monkeypatch, tmp_path):
    FakeKokoroRuntime.instances.clear()
    monkeypatch.setattr(kokoro, "KokoroOnnxRuntime", FakeKokoroRuntime)
    synthesizer = PersistentSynthesizer(
        _resources(tmp_path), "tts-kokoro-onnx-q8-0", _compute(),
    )

    synthesizer.load()
    result = synthesizer.synthesize(
        "Hello.", language="en", conditioning={"kind": "preset", "voiceId": "af_heart"},
        controls={"speed": 0.9, "volume": 0.5},
    )
    synthesizer.close()

    assert result["audio"].startswith("data:audio/wav;base64,")
    assert FakeKokoroRuntime.instances[0].calls == [("Hello.", {
        "voice": "af_heart", "language": "en", "speed": 0.9, "volume": 0.5,
    })]
    assert FakeKokoroRuntime.instances[0].unloaded


def test_local_import_detects_and_probes_kokoro_onnx(monkeypatch, tmp_path):
    model = tmp_path / "onnx" / "model_quantized.onnx"
    model.parent.mkdir()
    model.write_bytes(b"onnx")
    (tmp_path / "config.json").write_text(
        json.dumps({"model_type": "style_text_to_speech_2"}), encoding="utf-8",
    )
    (tmp_path / "tokenizer.json").write_text(
        json.dumps({"model": {"vocab": {"a": 43}}}), encoding="utf-8",
    )
    voices = tmp_path / "voices"
    voices.mkdir()
    (voices / "af_heart.bin").write_bytes(b"voice")

    root, entry = local_models.inspect_local(tmp_path)
    assert root == tmp_path
    assert (entry.adapter_id, entry.slot) == ("kokoro-onnx", "synthesis")
    assert entry.languages == ("en",)

    FakeKokoroRuntime.instances.clear()
    monkeypatch.setattr(kokoro, "KokoroOnnxRuntime", FakeKokoroRuntime)
    assert local_models._probe_runtime(root, entry, entry.adapter_id) == (
        "kokoro-onnx", "synthesis",
    )
    assert FakeKokoroRuntime.instances[0].unloaded
