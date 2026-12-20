"""Greedy KV-cache translation for decoder-only ONNX language models."""

from __future__ import annotations

import asyncio
import gc
import json
import re
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

import numpy as np

from .base import ProviderTranslation


_BOS = "<｜hy_begin▁of▁sentence｜>"
_USER = "<｜hy_User｜>"
_ASSISTANT = "<｜hy_Assistant｜>"
_KV_INPUT = re.compile(r"^past_key_values\.(\d+)\.(key|value)$")


def execution_provider_candidates(
    available: list[str] | tuple[str, ...],
    requested: str = "auto",
    *,
    allow_cpu_fallback: bool = True,
) -> list[tuple[str, ...]]:
    """Return provider chains from fastest compatible backend to CPU."""

    present = set(available)
    webgpu = next(
        (name for name in ("WebGpuExecutionProvider", "WebGPUExecutionProvider") if name in present),
        None,
    )
    order = [
        (
            "cuda",
            (
                "TensorrtExecutionProvider",
                "CUDAExecutionProvider",
            )
            if "TensorrtExecutionProvider" in present
            and "CUDAExecutionProvider" in present
            else ("CUDAExecutionProvider",)
            if "CUDAExecutionProvider" in present
            else None,
        ),
        ("cuda", "CUDAExecutionProvider" if "CUDAExecutionProvider" in present else None),
        ("coreml", "CoreMLExecutionProvider" if "CoreMLExecutionProvider" in present else None),
        ("webgpu", webgpu),
        ("dml", "DmlExecutionProvider" if "DmlExecutionProvider" in present else None),
        ("openvino", "OpenVINOExecutionProvider" if "OpenVINOExecutionProvider" in present else None),
        ("qnn", "QNNExecutionProvider" if "QNNExecutionProvider" in present else None),
        ("cpu", "CPUExecutionProvider" if "CPUExecutionProvider" in present else None),
    ]
    normalized = requested.casefold()
    if normalized not in ("", "auto"):
        if "cuda" in normalized or "tensorrt" in normalized:
            order = [item for item in order if item[0] == "cuda"]
        elif any(name in normalized for name in ("coreml", "metal", "mps")):
            order = [item for item in order if item[0] == "coreml"]
        elif "dml" in normalized or "directml" in normalized:
            order = [item for item in order if item[0] == "dml"]
        elif "openvino" in normalized:
            order = [item for item in order if item[0] == "openvino"]
        elif "qnn" in normalized:
            order = [item for item in order if item[0] == "qnn"]
        elif "webgpu" in normalized:
            order = [item for item in order if item[0] == "webgpu"]
        elif "cpu" in normalized:
            order = [item for item in order if item[0] == "cpu"]
        else:
            order = []
    cpu = "CPUExecutionProvider" if "CPUExecutionProvider" in present else None
    has_accelerator = any(kind != "cpu" and selection is not None for kind, selection in order)
    candidates: list[tuple[str, ...]] = []
    for kind, selection in order:
        if selection is None or (kind == "cpu" and has_accelerator and not allow_cpu_fallback):
            continue
        providers = selection if isinstance(selection, tuple) else (selection,)
        chain = (*providers, cpu) if kind != "cpu" and allow_cpu_fallback and cpu else providers
        chain = tuple(dict.fromkeys(chain))
        if chain not in candidates:
            candidates.append(chain)
    if not candidates and allow_cpu_fallback and cpu:
        candidates.append((cpu,))
    return candidates


def open_onnx_session(
    path: Path,
    *,
    requested: str = "auto",
    allow_cpu_fallback: bool = True,
    options_factory: Callable[[], Any] | None = None,
):
    import onnxruntime as ort

    candidates = execution_provider_candidates(
        ort.get_available_providers(), requested, allow_cpu_fallback=allow_cpu_fallback,
    )
    last_error = None
    for providers in candidates:
        options = options_factory() if options_factory else ort.SessionOptions()
        if "DmlExecutionProvider" in providers:
            options.enable_mem_pattern = False
            options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        try:
            session = ort.InferenceSession(str(path), sess_options=options, providers=list(providers))
            actual = session.get_providers()
            if actual and actual[0] == providers[0]:
                if not allow_cpu_fallback:
                    session.disable_fallback()
                return session
            last_error = RuntimeError(f"ONNX execution provider did not start: {providers[0]}")
        except Exception as error:
            last_error = error
    if last_error is not None:
        raise last_error
    raise RuntimeError(f"No ONNX execution provider is available for {requested}")


def render_hymt3_chat(template: str, user_content: str) -> str:
    """Render the pinned Hy-MT3 single-user chat template without executing repository code."""

    required = (_BOS, _USER, _ASSISTANT, "add_generation_prompt")
    if any(marker not in template for marker in required):
        raise ValueError("Hy-MT3 chat template is missing required markers")
    return f"{_BOS}{_USER}{user_content}{_ASSISTANT}"


def _numpy_type(onnx_type: str) -> type[np.generic]:
    if onnx_type == "tensor(float16)":
        return np.float16
    if onnx_type == "tensor(float)":
        return np.float32
    raise ValueError(f"Unsupported ONNX KV-cache type: {onnx_type}")


@dataclass(slots=True)
class _Bundle:
    session: Any
    tokenizer: Any
    chat_template: str
    eos_token_ids: tuple[int, ...]
    position_ids: bool
    layers: tuple[int, ...]
    kv_heads: int
    head_dim: int
    kv_dtype: type[np.generic]
    output_names: tuple[str, ...]
    backend: str


class OnnxCausalTranslationRuntime:
    def __init__(
        self,
        model_dir: Path,
        *,
        device: str = "auto",
        context_size: int = 8_192,
        max_new_tokens: int | None = None,
        threads: int = 0,
        allow_cpu_fallback: bool = True,
    ) -> None:
        self.model_dir = Path(model_dir)
        self.gemma = self.model_dir.name.startswith("translategemma-")
        self.device = device
        self.context_size = context_size
        self.max_new_tokens = max_new_tokens
        self.threads = threads
        self.allow_cpu_fallback = allow_cpu_fallback
        self._lock = threading.Lock()
        self._inference_lock = threading.Lock()
        self._bundle: _Bundle | None = None

    @property
    def loaded(self) -> bool:
        return self._bundle is not None

    @property
    def execution_backend(self) -> str:
        return self._bundle.backend if self._bundle else "unloaded"

    def _session(self, model_path: Path):
        import onnxruntime as ort

        def options_factory():
            options = ort.SessionOptions()
            if self.threads > 0:
                options.intra_op_num_threads = self.threads
            return options

        return open_onnx_session(
            model_path, requested=self.device, allow_cpu_fallback=self.allow_cpu_fallback,
            options_factory=options_factory,
        )

    def _load_bundle(self) -> _Bundle:
        from tokenizers import Tokenizer

        model_path = self.model_dir / "onnx" / "model_q4f16.onnx"
        tokenizer_path = self.model_dir / "tokenizer.json"
        template_path = self.model_dir / "chat_template.jinja"
        generation_path = self.model_dir / "generation_config.json"
        if self.gemma and (self.model_dir / "genai_config.json").is_file():
            model_path = self.model_dir / "model.onnx"
            generation_path = self.model_dir / "genai_config.json"
            weights = (self.model_dir / "model.onnx.data",)
        else:
            weights = (model_path.with_name(model_path.name + "_data"),)
            if self.gemma:
                weights += (model_path.with_name(model_path.name + "_data_1"),)
        required = (model_path, *weights, tokenizer_path, template_path, generation_path)
        missing = [path.relative_to(self.model_dir).as_posix() for path in required if not path.is_file()]
        if missing:
            raise FileNotFoundError("ONNX files are missing: " + ", ".join(missing))

        session = self._session(model_path)
        inputs = {item.name: item for item in session.get_inputs()}
        layers = tuple(sorted({int(match[1]) for name in inputs if (match := _KV_INPUT.match(name))}))
        if not layers or layers != tuple(range(len(layers))):
            raise ValueError("ONNX model has an incomplete KV-cache input set")
        for layer in layers:
            if f"past_key_values.{layer}.key" not in inputs or f"past_key_values.{layer}.value" not in inputs:
                raise ValueError(f"ONNX model is missing KV-cache inputs for layer {layer}")
        sample = inputs["past_key_values.0.key"]
        shape = sample.shape
        if len(shape) != 4 or not isinstance(shape[1], int) or not isinstance(shape[3], int):
            raise ValueError("ONNX model declares an unsupported KV-cache shape")
        output_names = tuple(item.name for item in session.get_outputs())
        required_outputs = {"logits", *(f"present.{layer}.{kind}" for layer in layers for kind in ("key", "value"))}
        if not required_outputs.issubset(output_names):
            raise ValueError("ONNX model has an incomplete KV-cache output set")
        generation = json.loads(generation_path.read_text(encoding="utf-8"))
        eos = generation.get("model", generation).get("eos_token_id")
        eos = [eos] if isinstance(eos, int) else eos
        if not isinstance(eos, list) or not eos or not all(isinstance(item, int) for item in eos):
            raise ValueError("ONNX generation config has no EOS token")
        return _Bundle(
            session=session,
            tokenizer=Tokenizer.from_file(str(tokenizer_path)),
            chat_template=template_path.read_text(encoding="utf-8"),
            eos_token_ids=tuple(eos),
            position_ids="position_ids" in inputs,
            layers=layers,
            kv_heads=shape[1],
            head_dim=shape[3],
            kv_dtype=_numpy_type(sample.type),
            output_names=output_names,
            backend=session.get_providers()[0],
        )

    def load(self) -> None:
        with self._lock:
            if self._bundle is not None:
                return
            try:
                self._bundle = self._load_bundle()
            except Exception as error:
                raise RuntimeError(
                    f"无法从 {self.model_dir} 加载 ONNX 翻译模型：{type(error).__name__}: {error}"
                ) from error

    def wait_idle(self) -> None:
        with self._inference_lock:
            pass

    def unload(self) -> None:
        with self._inference_lock:
            with self._lock:
                bundle = self._bundle
                self._bundle = None
            del bundle
            gc.collect()

    def _generate(self, prompt: str) -> str:
        self.load()
        bundle = self._bundle
        assert bundle is not None
        rendered = prompt if self.gemma else render_hymt3_chat(bundle.chat_template, prompt)
        encoded = bundle.tokenizer.encode(rendered, add_special_tokens=False)
        prompt_ids = list(encoded.ids)
        budget = min(self.max_new_tokens or self.context_size, self.context_size - len(prompt_ids))
        if budget < 1:
            raise ValueError("翻译原文超过模型上下文长度，请缩短原文或增大上下文窗口。")

        input_ids = np.asarray([prompt_ids], dtype=np.int64)
        past = {
            f"past_key_values.{layer}.{kind}": np.empty(
                (1, bundle.kv_heads, 0, bundle.head_dim), dtype=bundle.kv_dtype
            )
            for layer in bundle.layers
            for kind in ("key", "value")
        }
        generated: list[int] = []
        for _ in range(budget):
            total_length = len(prompt_ids) + len(generated)
            sequence_length = input_ids.shape[1]
            feeds = {
                "input_ids": input_ids,
                "attention_mask": np.ones((1, total_length), dtype=np.int64),
                "position_ids": np.arange(
                    total_length - sequence_length, total_length, dtype=np.int64
                ).reshape(1, sequence_length),
                **past,
            }
            if not bundle.position_ids:
                feeds.pop("position_ids")
            values = bundle.session.run(list(bundle.output_names), feeds)
            outputs = dict(zip(bundle.output_names, values, strict=True))
            token = int(np.argmax(np.asarray(outputs["logits"])[0, -1].astype(np.float32)))
            if token in bundle.eos_token_ids:
                break
            generated.append(token)
            input_ids = np.asarray([[token]], dtype=np.int64)
            past = {
                f"past_key_values.{layer}.{kind}": outputs[f"present.{layer}.{kind}"]
                for layer in bundle.layers
                for kind in ("key", "value")
            }
        else:
            raise ValueError("翻译达到输出上限，请缩短原文或增大上下文窗口。")
        return bundle.tokenizer.decode(generated, skip_special_tokens=True).strip()

    def _prompt(self, text: str, target: str, source: str = "auto") -> str:
        if self.gemma:
            from .translategemma import render
            return render(text, source, target)
        from .hymt2 import translation_prompt
        from ..model_capabilities import normalize
        from ..models.hymt3_catalog import HYMT3_LANGUAGE_NAMES
        from .index_translate_languages import LANGUAGE_NAMES

        code = normalize(target)
        target_name = HYMT3_LANGUAGE_NAMES.get(code) or LANGUAGE_NAMES.get(code, target)
        return translation_prompt(text, code, target_name)

    def translate_sync(self, text: str, source: str, target: str) -> str:
        with self._inference_lock:
            return self._generate(self._prompt(text, target, source))

    def translate_batch_sync(self, texts: list[str], source: str, target: str) -> list[str]:
        with self._inference_lock:
            return [self._generate(self._prompt(text, target, source)) for text in texts]


class OnnxCausalTranslationProvider:
    name = "onnx-causal"

    def __init__(self, model_dir: Path, **options: Any) -> None:
        self.runtime = OnnxCausalTranslationRuntime(model_dir, **options)

    async def translate(self, text: str, source: str, target: str) -> ProviderTranslation:
        content = await asyncio.to_thread(self.runtime.translate_sync, text, source, target)
        return ProviderTranslation(content, (source, target))

    async def translate_batch(self, texts: list[str], source: str, target: str) -> list[ProviderTranslation]:
        results = await asyncio.to_thread(self.runtime.translate_batch_sync, texts, source, target)
        return [ProviderTranslation(content, (source, target)) for content in results]
