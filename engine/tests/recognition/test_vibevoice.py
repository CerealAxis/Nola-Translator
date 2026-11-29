import numpy as np
import pytest
import torch

from nola_translator_engine.recognition.vibevoice import (
    VibeVoiceLlamaRuntime,
    VibeVoiceRuntime,
    _VibeVoiceBundle,
    _extract_transcription,
)


def test_vibevoice_parser_flattens_structured_speaker_output():
    raw = (
        '<|im_start|>assistant\n[{"Start":0,"End":1,"Speaker":0,'
        '"Content":"first"},{"Start":1,"End":2,"Speaker":1,'
        '"Content":"second"}]<|im_end|><|endoftext|>'
    )
    assert _extract_transcription(raw) == "first second"
    assert _extract_transcription(" plain transcript ") == "plain transcript"


def test_vibevoice_llama_uses_multimodal_prompt_and_parser():
    class Manager:
        ready = True
        device = "cpu"

        def chat_sync(self, messages, **_kwargs):
            self.messages = messages
            return '[{"Content":"hello"},{"Content":"world"}]'

    manager = Manager()
    runtime = VibeVoiceLlamaRuntime(manager)

    assert runtime.transcribe(np.ones(80), language="en") == ("hello world", "en")
    content = manager.messages[1]["content"]
    assert content[0]["type"] == "text"
    assert content[1]["type"] == "input_audio"


def test_vibevoice_transformers_resamples_16khz_input():
    runtime = VibeVoiceRuntime("unused")
    audio = runtime._audio(np.ones(16_000, dtype=np.float32))
    assert audio.shape == (24_000,)
    assert audio.dtype == np.float32 and audio.flags.c_contiguous


def test_vibevoice_transformers_uses_official_processor_contract():
    class Inputs(dict):
        def to(self, device, dtype):
            self.moved = device, dtype
            return self

    class Processor:
        def apply_transcription_request(self, audio, *, prompt):
            self.request = audio, prompt
            return Inputs(input_ids=torch.tensor([[1, 2]]), input_values=torch.ones(1, 3))

        def decode(self, generated, *, return_format):
            self.decoded = generated, return_format
            return ["decoded transcript"]

    class Model:
        def generate(self, **kwargs):
            self.options = kwargs
            return torch.tensor([[1, 2, 3, 4]])

    processor, model = Processor(), Model()
    runtime = VibeVoiceRuntime("unused", device="cpu")
    runtime._bundle = _VibeVoiceBundle(model=model, processor=processor)

    assert runtime.transcribe(np.ones(16), prefix="hot words", language="en") == (
        "decoded transcript",
        "en",
    )
    assert processor.request[1] == "hot words"
    assert processor.decoded[1] == "transcription_only"
    assert processor.decoded[0].tolist() == [[3, 4]]
    assert model.options["tokenizer_chunk_size"] == 64_000
    assert model.options["max_new_tokens"] == 4_096


def test_vibevoice_rejects_invalid_tokenizer_chunk_size():
    with pytest.raises(ValueError, match="multiple of 3200"):
        VibeVoiceRuntime("unused", tokenizer_chunk_size=3_201)
