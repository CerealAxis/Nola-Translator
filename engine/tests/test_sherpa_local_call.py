import base64
import io
import wave
from types import SimpleNamespace

import numpy as np
import pytest

from nola_translator_engine import local_call


def wav_data_url() -> str:
    output = io.BytesIO()
    with wave.open(output, "wb") as audio:
        audio.setnchannels(1)
        audio.setsampwidth(2)
        audio.setframerate(16_000)
        audio.writeframes(np.zeros(320, dtype="<i2").tobytes())
    return "data:audio/wav;base64," + base64.b64encode(output.getvalue()).decode("ascii")


@pytest.mark.asyncio
async def test_local_call_accepts_sherpa_engine_and_returns_transcript():
    model_id = "qwen3-asr-0.6b-onnx-int8"

    class Recognition:
        def transcribe(self, samples, *, language=None, prefix=None):
            assert samples.dtype == np.float32 and samples.size == 320
            assert language == "en" and prefix is None
            return "hello", "en"

    class Runtime:
        def __init__(self):
            self.resources = SimpleNamespace(record=lambda _model_id: SimpleNamespace(installed=True, kind="recognitionModel"))
            self.active_model_id = ""
            self._active_recognition_runtime = None
            self.llama_manager = SimpleNamespace(configure_parallel=lambda _count: None)

        async def _configure_device_plan(self, _command):
            pass

        async def _create_recognizer(self, command):
            assert command.config.compute.recognitionEngine == "sherpa"
            self.active_model_id = model_id
            self._active_recognition_runtime = Recognition()

        def _recognition_runtime(self):
            return self._active_recognition_runtime

    request = {
        "kind": "asr",
        "resourceId": model_id,
        "config": {
            "recognitionProvider": "local",
            "recognitionModelId": model_id,
            "sourceLanguage": "en",
            "targetLanguages": [],
            "compute": {"recognitionEngine": "sherpa", "recognitionDevice": "cpu"},
        },
        "audio": wav_data_url(),
    }

    assert await local_call.infer(request, Runtime()) == {"text": "hello", "language": "en"}
