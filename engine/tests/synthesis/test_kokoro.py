import base64
from contextlib import nullcontext
import io
import json
from pathlib import Path
import sys
from types import ModuleType, SimpleNamespace
import wave

import numpy as np

from nola_translator_engine.synthesis import kokoro


class FakePhonemizer:
    def __init__(self):
        self.calls = []

    def phonemize(self, text, *, british):
        self.calls.append((text, british))
        return "ab"


def test_onnx_runtime_uses_local_tokenizer_voice_and_audio_contract(monkeypatch, tmp_path):
    model = tmp_path / "onnx" / "model_quantized.onnx"
    model.parent.mkdir()
    model.write_bytes(b"onnx")
    (tmp_path / "tokenizer.json").write_text(json.dumps({"model": {"vocab": {"a": 43, "b": 44}}}))
    voices = tmp_path / "voices"
    voices.mkdir()
    np.zeros((510, 1, 256), dtype=np.float32).tofile(voices / "af_heart.bin")
    calls = []

    class Session:
        def __init__(self, path, *, sess_options, providers):
            calls.append((Path(path), providers, sess_options))

        def run(self, outputs, inputs):
            assert outputs is None
            assert inputs["input_ids"].tolist() == [[0, 43, 44, 0]]
            assert inputs["style"].shape == (1, 256)
            calls.append(("speed", inputs["speed"].tolist()))
            return [np.array([[-1, 0.5]], dtype=np.float32)]

    ort = ModuleType("onnxruntime")
    ort.SessionOptions = type("SessionOptions", (), {})
    ort.ExecutionMode = SimpleNamespace(ORT_SEQUENTIAL="sequential")
    ort.get_available_providers = lambda: ["CPUExecutionProvider"]
    ort.InferenceSession = Session
    monkeypatch.setitem(sys.modules, "onnxruntime", ort)
    monkeypatch.setattr(kokoro, "KokoroPhonemizer", FakePhonemizer)

    runtime = kokoro.KokoroOnnxRuntime(tmp_path)
    result = runtime.synthesize("Hello.", voice="af_heart", speed=1.25, volume=0.5)

    assert calls[0][0] == model and calls[0][1] == ["CPUExecutionProvider"]
    assert calls[1] == ("speed", [1.25])
    assert result.sample_rate == 24_000 and result.voices == ["af_heart"]
    assert np.frombuffer(result.chunks[0].pcm, dtype="<i2").tolist() == [-16384, 8192]
    wav = base64.b64decode(runtime.synthesize_data_uri("Hi").split(",", 1)[1])
    with wave.open(io.BytesIO(wav), "rb") as source:
        assert (source.getframerate(), source.getnchannels(), source.getsampwidth()) == (24_000, 1, 2)


def test_pytorch_runtime_uses_official_kmodel_without_network(monkeypatch, tmp_path):
    (tmp_path / "config.json").write_text("{}")
    (tmp_path / "kokoro-v1_0.pth").write_bytes(b"weights")
    voices = tmp_path / "voices"
    voices.mkdir()
    (voices / "bf_emma.pt").write_bytes(b"voice")
    calls = []

    class Audio:
        def detach(self): return self
        def float(self): return self
        def cpu(self): return self
        def numpy(self): return np.array([0.25, -0.25], dtype=np.float32)

    class Model:
        def __init__(self, **options):
            calls.append(("model", options))

        def to(self, device):
            calls.append(("device", device))
            return self

        def eval(self): return self

        def __call__(self, phonemes, style, speed):
            calls.append(("infer", phonemes, style, speed))
            return Audio()

    torch = ModuleType("torch")
    torch.load = lambda path, **options: calls.append(("voice", Path(path), options)) or ["style"] * 510
    torch.inference_mode = nullcontext
    package = ModuleType("kokoro")
    package.KModel = Model
    monkeypatch.setitem(sys.modules, "torch", torch)
    monkeypatch.setitem(sys.modules, "kokoro", package)
    monkeypatch.setattr(kokoro, "KokoroPhonemizer", FakePhonemizer)

    runtime = kokoro.KokoroPytorchRuntime(tmp_path, device="cuda:0")
    result = runtime.synthesize("Hello.", voice="bf_emma", language="en-GB")

    assert calls[0] == ("model", {
        "repo_id": "hexgrad/Kokoro-82M",
        "config": str(tmp_path / "config.json"),
        "model": str(tmp_path / "kokoro-v1_0.pth"),
    })
    assert ("device", "cuda:0") in calls
    assert ("infer", "ab", "style", 1.0) in calls
    assert np.frombuffer(result.chunks[0].pcm, dtype="<i2").tolist() == [8192, -8192]
    assert runtime._phonemizer.calls == [("Hello.", True)]
    runtime.unload()
    assert not runtime.loaded
