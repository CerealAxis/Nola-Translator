from importlib.metadata import PackageNotFoundError, version
from pathlib import Path
import subprocess
import sys
from types import SimpleNamespace

import pytest

from nola_translator_engine.synthesis import qwen3_tts


def test_runtime_checks_components_instead_of_pinning_versions(monkeypatch) -> None:
    installed = {name: "user-selected" for name in qwen3_tts._REQUIRED_DISTRIBUTIONS}
    monkeypatch.setattr(qwen3_tts, "_installed_version", installed.get)

    qwen3_tts._require_components()

    installed["transformers"] = None
    with pytest.raises(qwen3_tts.Qwen3TtsRuntimeError, match="transformers"):
        qwen3_tts._require_components()


def test_compatibility_import_does_not_mutate_transformers_globals() -> None:
    try:
        version("qwen-tts")
    except PackageNotFoundError:
        pytest.skip("qwen-tts wheel is installed by the Windows runtime build")

    source_root = Path(__file__).resolve().parents[2]
    script = r'''
import sys
sys.path.insert(0, sys.argv[1])
from transformers import masking_utils, modeling_rope_utils
from transformers.generation import GenerationMixin
from transformers.utils import generic

check = generic.check_model_inputs
causal = masking_utils.create_causal_mask
sliding = masking_utils.create_sliding_window_causal_mask
rope = modeling_rope_utils.ROPE_INIT_FUNCTIONS
rope_items = dict(rope)
prepare = GenerationMixin.prepare_inputs_for_generation

from nola_translator_engine.synthesis import qwen3_tts
model, config = qwen3_tts._import_components()

assert model.__name__ == "Qwen3TTSModel"
assert config.model_type == "qwen3_tts"
assert generic.check_model_inputs is check
assert masking_utils.create_causal_mask is causal
assert masking_utils.create_sliding_window_causal_mask is sliding
assert modeling_rope_utils.ROPE_INIT_FUNCTIONS is rope
assert dict(rope) == rope_items
assert GenerationMixin.prepare_inputs_for_generation is prepare
assert "sox" not in sys.modules and "torchaudio" not in sys.modules
'''
    result = subprocess.run(
        [sys.executable, "-I", "-c", script, str(source_root)], cwd=source_root,
        capture_output=True, text=True, timeout=90,
    )
    assert result.returncode == 0, result.stdout + result.stderr


def test_local_call_delegates_to_scoped_loader(monkeypatch, tmp_path) -> None:
    from nola_translator_engine import local_call

    sentinel = object()
    calls = []

    def load(root, device):
        calls.append((root, device))
        return sentinel

    monkeypatch.setattr(qwen3_tts, "load_qwen3_tts", load)

    assert local_call.load_qwen3_tts(tmp_path, "cpu") is sentinel
    assert calls == [(tmp_path, "cpu")]


def test_rope_compatibility_restores_nonpersistent_buffers() -> None:
    import torch

    class RopeModule(torch.nn.Module):
        def __init__(self):
            super().__init__()
            self.config = SimpleNamespace(
                hidden_size=8, num_attention_heads=2,
                rope_parameters={"rope_theta": 10_000.0},
            )
            self.rope_init_fn = qwen3_tts._default_rope_parameters
            self.register_buffer("inv_freq", torch.zeros(2), persistent=False)

    module = RopeModule()
    qwen3_tts._restore_rope_buffers(module)

    assert torch.count_nonzero(module.inv_freq) == module.inv_freq.numel()
    assert module.original_inv_freq is module.inv_freq
    assert module.attention_scaling == 1.0

    direct, _ = qwen3_tts._default_rope_parameters(SimpleNamespace(
        hidden_size=8, num_attention_heads=2, rope_theta=10_000.0,
    ))
    nested, _ = qwen3_tts._default_rope_parameters(SimpleNamespace(
        hidden_size=8, num_attention_heads=2,
        rope_parameters=SimpleNamespace(rope_theta=10_000.0),
    ))
    assert torch.equal(direct, nested)

    missing = SimpleNamespace(hidden_size=8, num_attention_heads=2)
    with pytest.raises(qwen3_tts.Qwen3TtsRuntimeError, match="rope_theta"):
        qwen3_tts._default_rope_parameters(missing)


def test_mimi_compatibility_restores_full_attention() -> None:
    import torch

    class MimiModule(torch.nn.Module):
        def __init__(self):
            super().__init__()
            self.config = SimpleNamespace(
                max_position_embeddings=8_192, sliding_window=4_096,
            )
            self.sliding_window = 4_096

    MimiModule.__module__ = "transformers.models.mimi.modeling_mimi"
    module = MimiModule()
    qwen3_tts._restore_mimi_full_attention(module)

    assert module.config.sliding_window == 8_192
    assert module.sliding_window == 8_192


def test_loader_restores_main_and_speech_tokenizer(monkeypatch, tmp_path) -> None:
    main = SimpleNamespace(speech_tokenizer=SimpleNamespace(model=object()))
    loaded = SimpleNamespace(model=main)
    config = SimpleNamespace(
        model_type="qwen3_tts", tokenizer_type="qwen3_tts_tokenizer_12hz",
        talker_config=SimpleNamespace(),
    )

    class ConfigClass:
        @classmethod
        def from_pretrained(cls, *args, **kwargs):
            return config

    class ModelClass:
        @classmethod
        def from_pretrained(cls, *args, **kwargs):
            return loaded

    rope_calls = []
    mimi_calls = []
    monkeypatch.setattr(qwen3_tts, "_require_components", lambda: None)
    monkeypatch.setattr(qwen3_tts, "_import_components", lambda: (ModelClass, ConfigClass))
    monkeypatch.setattr(qwen3_tts, "_restore_rope_buffers", rope_calls.append)
    monkeypatch.setattr(qwen3_tts, "_restore_mimi_full_attention", mimi_calls.append)

    assert qwen3_tts.load_qwen3_tts(tmp_path, "cpu") is loaded
    assert rope_calls == [main, main.speech_tokenizer.model]
    assert mimi_calls == [main.speech_tokenizer.model]
    assert config.talker_config.pad_token_id is None


def test_tiny_multistep_talker_and_tokenizer_forward_cover_tf5_compatibility() -> None:
    try:
        version("qwen-tts")
    except PackageNotFoundError:
        pytest.skip("qwen-tts wheel is installed by the Windows runtime build")

    import torch

    qwen3_tts._require_components()
    qwen3_tts._import_components()
    from qwen_tts.core.models.configuration_qwen3_tts import (
        Qwen3TTSTalkerCodePredictorConfig,
        Qwen3TTSTalkerConfig,
    )
    from qwen_tts.core.models.modeling_qwen3_tts import Qwen3TTSTalkerForConditionalGeneration
    from qwen_tts.core.tokenizer_12hz.configuration_qwen3_tts_tokenizer_v2 import (
        Qwen3TTSTokenizerV2DecoderConfig,
    )
    from qwen_tts.core.tokenizer_12hz.modeling_qwen3_tts_tokenizer_v2 import (
        Qwen3TTSTokenizerV2DecoderTransformerModel,
    )

    predictor = Qwen3TTSTalkerCodePredictorConfig(
        vocab_size=32, hidden_size=16, intermediate_size=32, num_hidden_layers=1,
        num_attention_heads=4, num_key_value_heads=2, head_dim=4,
        num_code_groups=4, pad_token_id=0, eos_token_id=1,
    )
    talker_config = Qwen3TTSTalkerConfig(
        code_predictor_config=predictor, vocab_size=64, hidden_size=128,
        intermediate_size=256, num_hidden_layers=1, num_attention_heads=2,
        num_key_value_heads=1, num_code_groups=4, text_hidden_size=128,
        text_vocab_size=64, rope_scaling={
            "rope_type": "default", "type": "default",
            "mrope_section": [24, 20, 20], "interleaved": True,
        },
        codec_eos_token_id=1, codec_think_id=2, codec_nothink_id=3,
        codec_think_bos_id=4, codec_think_eos_id=5, codec_pad_id=6,
        codec_bos_id=7, codec_language_id={"english": 8}, spk_id={},
        pad_token_id=0, eos_token_id=1,
    )
    talker = Qwen3TTSTalkerForConditionalGeneration(talker_config).eval()
    rope_modules = [
        module for module in talker.modules()
        if all(hasattr(module, name) for name in ("rope_init_fn", "config", "inv_freq"))
    ]
    assert rope_modules
    for module in rope_modules:
        module.inv_freq.zero_()
    qwen3_tts._restore_rope_buffers(talker)
    assert all(torch.count_nonzero(module.inv_freq) for module in rope_modules)
    with torch.inference_mode():
        result = talker.generate(
            inputs_embeds=torch.randn(1, 3, 128),
            attention_mask=torch.ones(1, 3, dtype=torch.long),
            trailing_text_hidden=torch.randn(1, 2, 128),
            tts_pad_embed=torch.randn(1, 1, 128),
            max_new_tokens=2, do_sample=False, subtalker_dosample=False,
            eos_token_id=None, pad_token_id=0,
            output_hidden_states=True, return_dict_in_generate=True,
        )
    assert result.sequences.shape == (1, 2)
    assert all(torch.isfinite(item[0][-1]).all() for item in result.hidden_states)

    tokenizer_config = Qwen3TTSTokenizerV2DecoderConfig(
        hidden_size=16, latent_dim=16, intermediate_size=32,
        num_hidden_layers=1, num_attention_heads=4, num_key_value_heads=2,
        num_quantizers=2, sliding_window=4,
    )
    tokenizer = Qwen3TTSTokenizerV2DecoderTransformerModel(tokenizer_config).eval()
    with torch.inference_mode():
        output = tokenizer(
            inputs_embeds=torch.randn(1, 3, 16), use_cache=False,
        ).last_hidden_state
    assert output.shape == (1, 3, 16)
    assert torch.isfinite(output).all()
