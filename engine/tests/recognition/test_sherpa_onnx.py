import sys
from types import SimpleNamespace

import numpy as np
import pytest

from nola_translator_engine.recognition.sherpa_onnx import SherpaOnnxModelUnavailable, SherpaOnnxRuntime


class FakeStream:
    def __init__(self):
        self.options = {}
        self.audio = None
        self.result = SimpleNamespace(text="")

    def set_option(self, key, value):
        self.options[key] = value

    def accept_waveform(self, sample_rate, audio):
        self.audio = (sample_rate, audio)


class FakeRecognizer:
    def __init__(self):
        self.streams = []

    def create_stream(self):
        stream = FakeStream()
        self.streams.append(stream)
        return stream

    def decode_stream(self, stream):
        stream.result.text = "  transcript <|endoftext|> invented suffix  "

    def decode_streams(self, streams):
        for index, stream in enumerate(streams):
            stream.result.text = f"batch-{index}<|endoftext|>invented suffix"


def model_dir(tmp_path):
    for path in ("conv_frontend.onnx", "encoder.int8.onnx", "decoder.int8.onnx"):
        (tmp_path / path).write_bytes(b"x")
    (tmp_path / "tokenizer").mkdir()
    return tmp_path


def test_qwen3_asr_uses_pinned_cpu_sherpa_api(tmp_path, monkeypatch):
    recognizer = FakeRecognizer()
    called = {}

    class OfflineRecognizer:
        @staticmethod
        def from_qwen3_asr(**kwargs):
            called.update(kwargs)
            return recognizer

    monkeypatch.setitem(sys.modules, "sherpa_onnx", SimpleNamespace(OfflineRecognizer=OfflineRecognizer))
    runtime = SherpaOnnxRuntime(model_dir(tmp_path), threads=3)
    text, language = runtime.transcribe(np.ones(320, dtype=np.float64), language="ko", prefix="ignored")

    assert (text, language) == ("transcript", "ko")
    assert called["provider"] == "cpu"
    assert called["feature_dim"] == 128
    assert called["max_total_len"] == 512
    assert called["max_new_tokens"] == 128
    assert called["encoder"].endswith("encoder.int8.onnx")
    assert recognizer.streams[0].options == {"language": "Korean"}
    sample_rate, audio = recognizer.streams[0].audio
    assert sample_rate == 16_000
    assert audio.dtype == np.float32 and audio.flags.c_contiguous
    assert runtime.describe() == "sherpa-onnx/cpu"


def test_qwen3_asr_batch_keeps_empty_clip_positions(tmp_path, monkeypatch):
    recognizer = FakeRecognizer()

    class OfflineRecognizer:
        @staticmethod
        def from_qwen3_asr(**_kwargs):
            return recognizer

    monkeypatch.setitem(sys.modules, "sherpa_onnx", SimpleNamespace(OfflineRecognizer=OfflineRecognizer))
    runtime = SherpaOnnxRuntime(model_dir(tmp_path))

    assert runtime.transcribe_batch([np.ones(16), np.array([]), np.ones(8)], language="tl") == [
        ("batch-0", "fil"), ("", None), ("batch-1", "fil"),
    ]
    assert [stream.options for stream in recognizer.streams] == [
        {"language": "Filipino"}, {"language": "Filipino"},
    ]


def test_qwen3_asr_rejects_incomplete_snapshot(tmp_path):
    with pytest.raises(SherpaOnnxModelUnavailable, match="模型文件缺失"):
        SherpaOnnxRuntime(tmp_path).load()
