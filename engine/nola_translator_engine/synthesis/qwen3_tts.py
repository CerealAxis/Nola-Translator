from __future__ import annotations

from functools import wraps
from importlib import import_module
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path
import sys
from threading import RLock
from types import ModuleType

from ..optional_components import QWEN_TTS, activate_component


_REQUIRED_DISTRIBUTIONS = (
    "qwen-tts",
    "transformers",
    "accelerate",
    "librosa",
    "soundfile",
)
_IMPORT_LOCK = RLock()
_COMPONENTS = None


class Qwen3TtsRuntimeError(RuntimeError):
    pass


def _installed_version(distribution: str) -> str | None:
    try:
        return version(distribution)
    except PackageNotFoundError:
        return None


def _require_components() -> None:
    activate_component(QWEN_TTS)
    missing = [name for name in _REQUIRED_DISTRIBUTIONS if _installed_version(name) is None]
    if missing:
        raise Qwen3TtsRuntimeError(
            "Qwen3-TTS runtime is missing required components: " + ", ".join(missing)
        )


def _default_rope_parameters(config, device=None, seq_len=None, layer_type=None):
    import torch

    head_dim = getattr(config, "head_dim", None) or config.hidden_size // config.num_attention_heads
    dim = int(head_dim * getattr(config, "partial_rotary_factor", 1.0))
    theta = getattr(config, "rope_theta", None)
    if theta is None:
        parameters = getattr(config, "rope_parameters", None)
        theta = parameters.get("rope_theta") if isinstance(parameters, dict) else getattr(parameters, "rope_theta", None)
    if theta is None:
        raise Qwen3TtsRuntimeError("Qwen3-TTS RoPE configuration has no rope_theta")
    positions = torch.arange(0, dim, 2, dtype=torch.int64, device=device).float()
    return 1.0 / (theta ** (positions / dim)), 1.0


def _restore_rope_buffers(model) -> None:
    import torch

    with torch.no_grad():
        for module in model.modules():
            if not all(hasattr(module, name) for name in ("rope_init_fn", "config", "inv_freq")):
                continue
            inv_freq, scaling = module.rope_init_fn(module.config, module.inv_freq.device)
            module.register_buffer("inv_freq", inv_freq, persistent=False)
            module.original_inv_freq = module.inv_freq
            module.attention_scaling = scaling


def _restore_mimi_full_attention(model) -> None:
    for module in model.modules():
        if not module.__class__.__module__.startswith("transformers.models.mimi"):
            continue
        config = getattr(module, "config", None)
        if config is None or not hasattr(config, "sliding_window"):
            continue
        full_window = config.max_position_embeddings
        config.sliding_window = full_window
        if hasattr(module, "sliding_window"):
            module.sliding_window = full_window


def _compatible_mask(mask_function):
    @wraps(mask_function)
    def wrapped(*args, **kwargs):
        if "input_embeds" in kwargs:
            kwargs["inputs_embeds"] = kwargs.pop("input_embeds")
        cache_position = kwargs.pop("cache_position", None)
        if cache_position is not None and kwargs.get("position_ids") is None:
            kwargs["position_ids"] = cache_position.unsqueeze(0) if cache_position.ndim == 1 else cache_position
        return mask_function(*args, **kwargs)

    return wrapped


def _install_25hz_placeholders() -> list[str]:
    from transformers import PretrainedConfig, PreTrainedModel

    config_name = "qwen_tts.core.tokenizer_25hz.configuration_qwen3_tts_tokenizer_v1"
    model_name = "qwen_tts.core.tokenizer_25hz.modeling_qwen3_tts_tokenizer_v1"
    inserted = []

    class Qwen3TTSTokenizerV1Config(PretrainedConfig):
        model_type = "qwen3_tts_tokenizer_25hz"

    class Qwen3TTSTokenizerV1Model(PreTrainedModel):
        config_class = Qwen3TTSTokenizerV1Config

        def __init__(self, config):
            raise Qwen3TtsRuntimeError("Nola supports only Qwen3-TTS 12Hz model snapshots")

    for name, attribute, value in (
        (config_name, "Qwen3TTSTokenizerV1Config", Qwen3TTSTokenizerV1Config),
        (model_name, "Qwen3TTSTokenizerV1Model", Qwen3TTSTokenizerV1Model),
    ):
        if name in sys.modules:
            continue
        module = ModuleType(name)
        setattr(module, attribute, value)
        sys.modules[name] = module
        inserted.append(name)
    return inserted


def _patch_local_transformers_references() -> None:
    from transformers.masking_utils import create_causal_mask, create_sliding_window_causal_mask
    from transformers.modeling_rope_utils import ROPE_INIT_FUNCTIONS

    rope_functions = dict(ROPE_INIT_FUNCTIONS)
    rope_functions["default"] = _default_rope_parameters
    for name in (
        "qwen_tts.core.models.modeling_qwen3_tts",
        "qwen_tts.core.tokenizer_12hz.modeling_qwen3_tts_tokenizer_v2",
    ):
        module = import_module(name)
        module.ROPE_INIT_FUNCTIONS = dict(rope_functions)
        module.create_causal_mask = _compatible_mask(create_causal_mask)
        module.create_sliding_window_causal_mask = _compatible_mask(create_sliding_window_causal_mask)

    modeling = import_module("qwen_tts.core.models.modeling_qwen3_tts")
    talker_class = modeling.Qwen3TTSTalkerForConditionalGeneration
    original_prepare = talker_class.prepare_inputs_for_generation

    @wraps(original_prepare)
    def prepare_inputs_for_generation(self, *args, **kwargs):
        import torch

        prepared = original_prepare(self, *args, **kwargs)
        if prepared.get("cache_position") is not None:
            return prepared
        inputs = prepared.get("inputs_embeds")
        if inputs is None:
            inputs = prepared.get("input_ids")
        if inputs is None:
            raise Qwen3TtsRuntimeError("Qwen3-TTS generation produced no model input")
        cache = prepared.get("past_key_values")
        start = cache.get_seq_length() if cache is not None else 0
        prepared["cache_position"] = torch.arange(
            start, start + inputs.shape[1], device=inputs.device
        )
        return prepared

    talker_class.prepare_inputs_for_generation = prepare_inputs_for_generation


def _import_components():
    global _COMPONENTS
    _require_components()
    with _IMPORT_LOCK:
        if _COMPONENTS is not None:
            return _COMPONENTS
        if "qwen_tts" in sys.modules:
            raise Qwen3TtsRuntimeError("Qwen3-TTS must be imported through the Nola compatibility layer")

        inserted = _install_25hz_placeholders()
        from transformers.utils import generic

        original_check_model_inputs = generic.check_model_inputs

        def compatible_check_model_inputs(function=None):
            return original_check_model_inputs if function is None else original_check_model_inputs(function)

        generic.check_model_inputs = compatible_check_model_inputs
        try:
            qwen_tts = import_module("qwen_tts")
            configuration = import_module("qwen_tts.core.models.configuration_qwen3_tts")
        except Exception:
            for name in inserted:
                sys.modules.pop(name, None)
            raise
        finally:
            generic.check_model_inputs = original_check_model_inputs

        _patch_local_transformers_references()
        _COMPONENTS = qwen_tts.Qwen3TTSModel, configuration.Qwen3TTSConfig
        return _COMPONENTS


def load_qwen3_tts(root: Path, device: str):
    _require_components()
    try:
        model_class, config_class = _import_components()
    except Qwen3TtsRuntimeError:
        raise
    except Exception as error:
        raise Qwen3TtsRuntimeError(f"Could not initialize the Qwen3-TTS runtime: {error}") from error

    config = config_class.from_pretrained(str(root), local_files_only=True)
    if config.model_type != "qwen3_tts" or config.tokenizer_type != "qwen3_tts_tokenizer_12hz":
        raise Qwen3TtsRuntimeError("Nola supports only official Qwen3-TTS 12Hz model snapshots")
    if not hasattr(config.talker_config, "pad_token_id"):
        config.talker_config.pad_token_id = None
    loaded = model_class.from_pretrained(
        str(root), config=config, device_map=device, local_files_only=True
    )
    _restore_rope_buffers(loaded.model)
    speech_tokenizer = loaded.model.speech_tokenizer.model
    _restore_rope_buffers(speech_tokenizer)
    _restore_mimi_full_attention(speech_tokenizer)
    return loaded
