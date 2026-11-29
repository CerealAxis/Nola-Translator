from types import SimpleNamespace

import numpy as np
import pytest

from nola_translator_engine.translation.onnx_causal import (
    _Bundle,
    OnnxCausalTranslationRuntime,
    execution_provider_candidates,
    render_hymt3_chat,
)


TEMPLATE = (
    "{% if messages %}<｜hy_begin▁of▁sentence｜><｜hy_User｜>{{ message }}"
    "{% if add_generation_prompt %}<｜hy_Assistant｜>{% endif %}{% endif %}"
)


class FakeTokenizer:
    def __init__(self):
        self.prompt = ""
        self.decoded: list[int] = []

    def encode(self, text, add_special_tokens=False):
        assert add_special_tokens is False
        self.prompt = text
        return SimpleNamespace(ids=[10, 11])

    def decode(self, tokens, skip_special_tokens=True):
        assert skip_special_tokens is True
        self.decoded = list(tokens)
        return "译文"


class FakeSession:
    def __init__(self):
        self.feeds = []
        self.first_cache = np.ones((1, 4, 2, 128), dtype=np.float16)

    def run(self, output_names, feeds):
        self.feeds.append(feeds)
        sequence = feeds["input_ids"].shape[1]
        logits = np.zeros((1, sequence, 64), dtype=np.float16)
        token = 42 if len(self.feeds) == 1 else 9
        logits[0, -1, token] = 1
        length = feeds["attention_mask"].shape[1]
        cache = self.first_cache if len(self.feeds) == 1 else np.ones((1, 4, length, 128), dtype=np.float16)
        values = {"logits": logits, "present.0.key": cache, "present.0.value": cache}
        return [values[name] for name in output_names]


def test_provider_selection_prefers_webgpu_then_dml_then_cpu():
    available = ["CPUExecutionProvider", "DmlExecutionProvider", "WebGpuExecutionProvider"]

    assert execution_provider_candidates(available) == [
        ("WebGpuExecutionProvider", "CPUExecutionProvider"),
        ("DmlExecutionProvider", "CPUExecutionProvider"),
        ("CPUExecutionProvider",),
    ]
    assert execution_provider_candidates(available, "dml:0") == [
        ("DmlExecutionProvider", "CPUExecutionProvider"),
    ]
    assert execution_provider_candidates(available, "webgpu", allow_cpu_fallback=False) == [
        ("WebGpuExecutionProvider",),
    ]


def test_provider_selection_falls_back_to_cpu_when_requested_backend_is_missing():
    assert execution_provider_candidates(["CPUExecutionProvider"], "webgpu") == [
        ("CPUExecutionProvider",),
    ]
    assert execution_provider_candidates(["CPUExecutionProvider"], "webgpu", allow_cpu_fallback=False) == []


def test_chat_renderer_rejects_an_unrelated_template():
    assert render_hymt3_chat(TEMPLATE, "Hello") == (
        "<｜hy_begin▁of▁sentence｜><｜hy_User｜>Hello<｜hy_Assistant｜>"
    )
    with pytest.raises(ValueError, match="required markers"):
        render_hymt3_chat("{{ message }}", "Hello")


def test_runtime_runs_greedy_decode_and_reuses_the_kv_cache(tmp_path):
    session = FakeSession()
    tokenizer = FakeTokenizer()
    bundle = _Bundle(
        session=session,
        tokenizer=tokenizer,
        chat_template=TEMPLATE,
        eos_token_id=9,
        layers=(0,),
        kv_heads=4,
        head_dim=128,
        kv_dtype=np.float16,
        output_names=("logits", "present.0.key", "present.0.value"),
        backend="WebGpuExecutionProvider",
    )
    runtime = OnnxCausalTranslationRuntime(tmp_path, context_size=16, max_new_tokens=4)
    runtime._load_bundle = lambda: bundle  # type: ignore[method-assign]

    result = runtime.translate_sync("Hello", "en", "zh")

    assert result == "译文"
    assert runtime.execution_backend == "WebGpuExecutionProvider"
    assert "Translate the following text into Chinese" in tokenizer.prompt
    assert tokenizer.prompt.startswith("<｜hy_begin▁of▁sentence｜><｜hy_User｜>")
    assert tokenizer.decoded == [42]
    assert len(session.feeds) == 2
    first, second = session.feeds
    assert first["past_key_values.0.key"].shape == (1, 4, 0, 128)
    assert first["attention_mask"].shape == (1, 2)
    assert first["position_ids"].tolist() == [[0, 1]]
    assert second["input_ids"].tolist() == [[42]]
    assert second["attention_mask"].shape == (1, 3)
    assert second["position_ids"].tolist() == [[2]]
    assert second["past_key_values.0.key"] is session.first_cache


def test_runtime_rejects_a_prompt_that_fills_the_context(tmp_path):
    tokenizer = FakeTokenizer()
    bundle = _Bundle(
        session=FakeSession(), tokenizer=tokenizer, chat_template=TEMPLATE, eos_token_id=9,
        layers=(0,), kv_heads=4, head_dim=128, kv_dtype=np.float16,
        output_names=("logits", "present.0.key", "present.0.value"), backend="CPUExecutionProvider",
    )
    runtime = OnnxCausalTranslationRuntime(tmp_path, context_size=2)
    runtime._load_bundle = lambda: bundle  # type: ignore[method-assign]

    with pytest.raises(ValueError, match="上下文长度"):
        runtime.translate_sync("Hello", "en", "zh")
