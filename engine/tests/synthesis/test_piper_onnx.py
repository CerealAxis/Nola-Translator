import base64
import io
from pathlib import Path
import sys
import threading
from types import ModuleType, SimpleNamespace
import wave

import numpy as np
import pytest

from nola_translator_engine.synthesis.piper_onnx import PiperOnnxRuntime, PiperOnnxUnavailable


class FakeSynthesisConfig:
    def __init__(self, **kwargs):
        self.__dict__.update(kwargs)


class FakeVoice:
    loads = []

    def __init__(self):
        self.config = SimpleNamespace(speaker_id_map={"speaker-7": 7}, num_speakers=8, default_speaker_id=3)
        self.calls = []

    @classmethod
    def load(cls, model, *, config_path, use_cuda):
        instance = cls()
        cls.loads.append((Path(model), Path(config_path), use_cuda, instance))
        return instance

    def synthesize(self, text, *, syn_config):
        self.calls.append((text, syn_config))
        return iter((
            SimpleNamespace(sample_rate=22_050, sample_channels=1, sample_width=2,
                            audio_float_array=np.array([-1.0, 0.5], dtype=np.float32)),
            SimpleNamespace(sample_rate=22_050, sample_channels=1, sample_width=2,
                            audio_float_array=np.array([0.0, 1.0], dtype=np.float32)),
        ))


@pytest.fixture
def piper_module(monkeypatch):
    FakeVoice.loads.clear()
    module = ModuleType("piper")
    module.PiperVoice = FakeVoice
    module.SynthesisConfig = FakeSynthesisConfig
    monkeypatch.setitem(sys.modules, "piper", module)
    return module


@pytest.fixture
def model_dir(tmp_path):
    nested = tmp_path / "en" / "voice"
    nested.mkdir(parents=True)
    (nested / "voice.onnx").write_bytes(b"onnx")
    (nested / "voice.onnx.json").write_text("{}", encoding="utf8")
    return tmp_path


def test_runtime_returns_gateway_pcm_and_wav_contract(model_dir, piper_module):
    runtime = PiperOnnxRuntime(model_dir, use_cuda=True)
    result = runtime.synthesize("Hello.", voice="speaker-7", speed=2, volume=0.5)

    model, config, cuda, loaded_voice = FakeVoice.loads[0]
    assert model.name == "voice.onnx" and config == Path(f"{model}.json") and cuda is True
    text, synthesis = loaded_voice.calls[0]
    assert text == "Hello."
    assert (synthesis.speaker_id, synthesis.length_scale, synthesis.volume) == (7, 0.5, 0.5)
    assert runtime.describe() == "Piper ONNX/cuda"
    assert result.sample_rate == 22_050 and result.voices == ["speaker-7"]
    assert [(chunk.seq, chunk.terminal) for chunk in result.chunks] == [(0, False), (1, True)]
    assert np.frombuffer(result.chunks[0].pcm, dtype="<i2").tolist() == [-32768, 16384]
    assert np.frombuffer(result.chunks[1].pcm, dtype="<i2").tolist() == [0, 32767]

    wav_data = runtime.synthesize_wav("Hello.")
    with wave.open(io.BytesIO(wav_data), "rb") as source:
        assert (source.getframerate(), source.getnchannels(), source.getsampwidth(), source.getnframes()) == (22_050, 1, 2, 4)
    encoded = runtime.synthesize_data_uri("Hello.")
    assert encoded.startswith("data:audio/wav;base64,")
    assert base64.b64decode(encoded.split(",", 1)[1]).startswith(b"RIFF")


def test_runtime_load_is_idempotent_and_unload_waits_for_inference(model_dir, piper_module, monkeypatch):
    entered = threading.Event()
    release = threading.Event()

    def blocking_synthesize(self, text, *, syn_config):
        entered.set()
        assert release.wait(2)
        return iter((SimpleNamespace(sample_rate=24_000, sample_channels=1, sample_width=2,
                                     audio_float_array=np.ones(2, dtype=np.float32)),))

    monkeypatch.setattr(piper_module.PiperVoice, "synthesize", blocking_synthesize)
    runtime = PiperOnnxRuntime(model_dir)
    worker = threading.Thread(target=runtime.synthesize, args=("Hello",))
    worker.start()
    assert entered.wait(2)

    unload_started = threading.Event()
    unloader = threading.Thread(target=lambda: (unload_started.set(), runtime.unload()))
    unloader.start()
    assert unload_started.wait(2) and runtime.loaded
    release.set()
    worker.join(2)
    unloader.join(2)
    assert not worker.is_alive() and not unloader.is_alive() and not runtime.loaded
    assert len(FakeVoice.loads) == 1


def test_runtime_rejects_missing_ambiguous_or_invalid_inputs(tmp_path, model_dir, piper_module):
    with pytest.raises(PiperOnnxUnavailable, match="一个模型"):
        PiperOnnxRuntime(tmp_path / "missing").load()
    (model_dir / "second.onnx").write_bytes(b"onnx")
    (model_dir / "second.onnx.json").write_text("{}", encoding="utf8")
    with pytest.raises(PiperOnnxUnavailable, match="实际找到 2 个"):
        PiperOnnxRuntime(model_dir).load()

    (model_dir / "second.onnx").unlink()
    (model_dir / "second.onnx.json").unlink()
    runtime = PiperOnnxRuntime(model_dir)
    for text in ("", "  "):
        with pytest.raises(ValueError, match="empty"):
            runtime.synthesize(text)
    for options in ({"speed": 0}, {"speed": float("nan")}, {"volume": -1}):
        with pytest.raises(ValueError, match="finite"):
            runtime.synthesize("Hello", **options)
    assert runtime.synthesize("Hello", volume=0).chunks
    with pytest.raises(ValueError, match="not provided"):
        runtime.synthesize("Hello", voice="unknown")
