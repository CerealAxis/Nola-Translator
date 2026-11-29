import sys
from types import SimpleNamespace

import numpy as np
import pytest

from nola_translator_engine.recognition.sensevoice_sherpa import (
    SenseVoiceSherpaRuntime,
    SenseVoiceSherpaUnavailable,
)


class FakeStream:
    def __init__(self):
        self.audio = None
        self.result = SimpleNamespace(text="", lang="")

    def accept_waveform(self, sample_rate, audio):
        self.audio = sample_rate, audio


class FakeRecognizer:
    def __init__(self):
        self.streams = []

    def create_stream(self):
        stream = FakeStream()
        self.streams.append(stream)
        return stream

    def decode_stream(self, stream):
        stream.result = SimpleNamespace(text=" 识别结果 ", lang="<|zh|>")

    def decode_streams(self, streams):
        for index, stream in enumerate(streams):
            stream.result = SimpleNamespace(text=f"batch-{index}", lang="en")


def _model_dir(tmp_path):
    (tmp_path / "model.int8.onnx").write_bytes(b"model")
    (tmp_path / "tokens.txt").write_text("token", encoding="utf-8")
    return tmp_path


def test_sensevoice_uses_the_native_sherpa_api(tmp_path, monkeypatch):
    recognizer = FakeRecognizer()
    called = {}

    class OfflineRecognizer:
        @staticmethod
        def from_sense_voice(**kwargs):
            called.update(kwargs)
            return recognizer

    monkeypatch.setitem(
        sys.modules,
        "sherpa_onnx",
        SimpleNamespace(OfflineRecognizer=OfflineRecognizer),
    )
    runtime = SenseVoiceSherpaRuntime(_model_dir(tmp_path), threads=2)

    assert runtime.transcribe(np.ones(160, dtype=np.float64), language="ja") == (
        "识别结果",
        "zh",
    )
    assert called["model"].endswith("model.int8.onnx")
    assert called["tokens"].endswith("tokens.txt")
    assert called["language"] == "" and called["use_itn"] is True
    assert called["feature_dim"] == 80 and called["provider"] == "cpu"
    rate, audio = recognizer.streams[0].audio
    assert rate == 16_000 and audio.dtype == np.float32 and audio.flags.c_contiguous


def test_sensevoice_batch_preserves_empty_positions(tmp_path, monkeypatch):
    recognizer = FakeRecognizer()

    class OfflineRecognizer:
        from_sense_voice = staticmethod(lambda **_kwargs: recognizer)

    monkeypatch.setitem(
        sys.modules,
        "sherpa_onnx",
        SimpleNamespace(OfflineRecognizer=OfflineRecognizer),
    )
    runtime = SenseVoiceSherpaRuntime(_model_dir(tmp_path))

    assert runtime.transcribe_batch([np.ones(4), np.array([]), np.ones(3)]) == [
        ("batch-0", "en"),
        ("", None),
        ("batch-1", "en"),
    ]


def test_sensevoice_rejects_incomplete_snapshot(tmp_path):
    with pytest.raises(SenseVoiceSherpaUnavailable, match="模型文件缺失"):
        SenseVoiceSherpaRuntime(tmp_path).load()
