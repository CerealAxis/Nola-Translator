"""Offline Kokoro-82M synthesis for the official PyTorch and community ONNX weights."""
from __future__ import annotations

import base64
import gc
import importlib.util
import io
import json
import math
from pathlib import Path
import re
import sys
import threading
from types import ModuleType
from typing import Any, Iterable
import wave

import numpy as np

from ..backend.gateway.operations import SynthesisChunk, SynthesisResult
from ..recognition.base import ModelUnavailable


SAMPLE_RATE = 24_000
_KMODEL_IMPORT_LOCK = threading.Lock()


class KokoroUnavailable(ModelUnavailable):
    pass


def _official_kmodel():
    """Load the official model module without importing Kokoro's unused G2P pipeline."""
    with _KMODEL_IMPORT_LOCK:
        package = sys.modules.get("kokoro")
        existing = getattr(package, "KModel", None) if package is not None else None
        if existing is not None:
            return existing
        package_spec = importlib.util.find_spec("kokoro")
        locations = tuple(package_spec.submodule_search_locations or ()) if package_spec else ()
        if not locations:
            raise ImportError("the kokoro package is not installed")
        package_dir = Path(locations[0])
        created_package = package is None
        if created_package:
            package = ModuleType("kokoro")
            package.__file__ = str(package_dir / "__init__.py")
            package.__package__ = "kokoro"
            package.__path__ = [str(package_dir)]
            package.__spec__ = package_spec
            sys.modules["kokoro"] = package
        model_spec = importlib.util.spec_from_file_location("kokoro.model", package_dir / "model.py")
        if model_spec is None or model_spec.loader is None:
            if created_package:
                sys.modules.pop("kokoro", None)
            raise ImportError("the kokoro model module is unavailable")
        module = importlib.util.module_from_spec(model_spec)
        sys.modules["kokoro.model"] = module
        try:
            model_spec.loader.exec_module(module)
            package.KModel = module.KModel
            return module.KModel
        except BaseException:
            sys.modules.pop("kokoro.model", None)
            if created_package:
                sys.modules.pop("kokoro", None)
            raise


class KokoroPhonemizer:
    _REPLACEMENTS = tuple(sorted({
        "ʔˌn\u0329": "ʔn", "ʔn\u0329": "ʔn",
        "a^ɪ": "I", "a^ʊ": "W", "d^ʒ": "ʤ", "e^ɪ": "A", "e": "A",
        "t^ʃ": "ʧ", "ɔ^ɪ": "Y", "ə^l": "ᵊl", "ʲo": "jo", "ʲə": "jə",
        "ʲ": "", "ɚ": "əɹ", "r": "ɹ", "x": "k", "ç": "k", "ɐ": "ə",
        "ɬ": "l", "\u0303": "",
    }.items(), key=lambda pair: -len(pair[0])))

    def __init__(self) -> None:
        try:
            import espeakng_loader
            from phonemizer.backend import EspeakBackend
            from phonemizer.backend.espeak.wrapper import EspeakWrapper
        except ImportError as error:
            raise KokoroUnavailable(
                "Kokoro requires the phonemizer-fork and espeakng-loader runtime components."
            ) from error
        EspeakWrapper.set_library(espeakng_loader.get_library_path())
        EspeakWrapper.set_data_path(espeakng_loader.get_data_path())
        self._backend = {
            False: EspeakBackend(language="en-us", preserve_punctuation=True, with_stress=True, tie="^"),
            True: EspeakBackend(language="en-gb", preserve_punctuation=True, with_stress=True, tie="^"),
        }

    def phonemize(self, text: str, *, british: bool) -> str:
        values = self._backend[british].phonemize([text])
        phonemes = values[0].strip() if values else ""
        for old, new in self._REPLACEMENTS:
            phonemes = phonemes.replace(old, new)
        phonemes = re.sub(r"(\S)\u0329", r"ᵊ\1", phonemes).replace(chr(809), "")
        if british:
            phonemes = phonemes.replace("e^ə", "ɛː").replace("iə", "ɪə").replace("ə^ʊ", "Q")
        else:
            phonemes = phonemes.replace("o^ʊ", "O").replace("ɜːɹ", "ɜɹ")
            phonemes = phonemes.replace("ɜː", "ɜɹ").replace("ɪə", "iə").replace("ː", "")
        return phonemes.replace("o", "ɔ").replace("ɾ", "T").replace("ʔ", "t").replace("^", "")


def _chunks(value: str, limit: int = 500) -> Iterable[str]:
    remaining = value.strip()
    while len(remaining) > limit:
        window = remaining[:limit]
        boundary = max((window.rfind(mark) for mark in ".!?;,:—… "), default=-1)
        end = boundary + 1 if boundary >= limit // 2 else limit
        chunk = remaining[:end].strip()
        if chunk:
            yield chunk
        remaining = remaining[end:].strip()
    if remaining:
        yield remaining


def _number(value: float | None, name: str, default: float, *, allow_zero: bool = False) -> float:
    if value is None:
        return default
    number = float(value)
    if not math.isfinite(number) or number < 0 or not allow_zero and number == 0:
        raise ValueError(f"Kokoro {name} must be finite and {'non-negative' if allow_zero else 'positive'}")
    return number


def _pcm(audio: Any, volume: float) -> bytes:
    samples = np.asarray(audio, dtype=np.float32).reshape(-1)
    if not samples.size or not np.isfinite(samples).all():
        raise KokoroUnavailable("Kokoro returned invalid audio")
    samples = np.clip(samples * volume, -1, 32767 / 32768)
    return np.rint(samples * 32768).astype("<i2").tobytes()


class _KokoroRuntime:
    def __init__(self, model_dir: Path) -> None:
        self.model_dir = Path(model_dir)
        self._phonemizer: KokoroPhonemizer | None = None
        self._lock = threading.RLock()

    @property
    def loaded(self) -> bool:
        raise NotImplementedError

    def voices(self) -> list[str]:
        raise NotImplementedError

    def _synthesize_chunk(self, phonemes: str, voice: str, speed: float) -> Any:
        raise NotImplementedError

    def synthesize(
        self, text: str, *, voice: str | None = None, language: str = "en",
        speed: float | None = None, volume: float | None = None,
    ) -> SynthesisResult:
        if not isinstance(text, str) or not text.strip():
            raise ValueError("Speech synthesis text is empty")
        speed = _number(speed, "speed", 1.0)
        volume = _number(volume, "volume", 1.0, allow_zero=True)
        with self._lock:
            self.load()
            voices = self.voices()
            voice = voice or ("af_heart" if "af_heart" in voices else voices[0] if voices else "")
            if voice not in voices:
                raise ValueError("Selected voice is not provided by this Kokoro model")
            british = voice.startswith("b") or language.casefold().replace("_", "-") in ("en-gb", "en-uk")
            phonemes = self._phonemizer.phonemize(text, british=british)
            parts = list(_chunks(phonemes))
            if not parts:
                raise KokoroUnavailable("Kokoro phonemizer returned no supported phonemes")
            chunks = [
                SynthesisChunk(_pcm(self._synthesize_chunk(part, voice, speed), volume), SAMPLE_RATE, seq=index)
                for index, part in enumerate(parts)
            ]
            chunks[-1].terminal = True
            return SynthesisResult(chunks, voices=voices, sample_rate=SAMPLE_RATE)

    def synthesize_wav(self, text: str, **kwargs: Any) -> bytes:
        result = self.synthesize(text, **kwargs)
        output = io.BytesIO()
        with wave.open(output, "wb") as target:
            target.setnchannels(1)
            target.setsampwidth(2)
            target.setframerate(result.sample_rate)
            for chunk in result.chunks:
                target.writeframes(chunk.pcm)
        return output.getvalue()

    def synthesize_data_uri(self, text: str, **kwargs: Any) -> str:
        encoded = base64.b64encode(self.synthesize_wav(text, **kwargs)).decode("ascii")
        return "data:audio/wav;base64," + encoded

    def wait_idle(self) -> None:
        with self._lock:
            pass


class KokoroOnnxRuntime(_KokoroRuntime):
    def __init__(self, model_dir: Path, *, use_acceleration: bool = True,
                 allow_cpu_fallback: bool = True) -> None:
        super().__init__(model_dir)
        self._use_acceleration = use_acceleration
        self._allow_cpu_fallback = allow_cpu_fallback
        self._session = None
        self._vocab: dict[str, int] = {}
        self._voices: dict[str, np.ndarray] = {}

    @property
    def loaded(self) -> bool:
        return self._session is not None

    def load(self) -> None:
        with self._lock:
            if self.loaded:
                return
            models = sorted(path for path in self.model_dir.rglob("*.onnx") if path.is_file())
            tokenizer = self.model_dir / "tokenizer.json"
            voices = sorted(self.model_dir.rglob("voices/*.bin"))
            if len(models) != 1 or not tokenizer.is_file() or not voices:
                raise KokoroUnavailable("Kokoro ONNX requires one graph, tokenizer.json, and at least one voice")
            try:
                import onnxruntime as ort
                data = json.loads(tokenizer.read_text(encoding="utf-8"))
                vocab = data["model"]["vocab"]
                if not isinstance(vocab, dict) or not vocab:
                    raise ValueError("empty tokenizer vocabulary")
                session = self._open_graph(ort, models[0])
                loaded_voices = {
                    path.stem: np.fromfile(path, dtype=np.float32).reshape(-1, 1, 256)
                    for path in voices
                }
            except Exception as error:
                raise KokoroUnavailable(f"Kokoro ONNX could not load: {error}") from error
            self._session = session
            self._vocab = {str(key): int(value) for key, value in vocab.items()}
            self._voices = loaded_voices
            self._phonemizer = KokoroPhonemizer()

    def _open_graph(self, ort, graph: Path):
        options = ort.SessionOptions()
        # Higher optimization levels can crash or emit NaNs on these mixed-precision exports.
        if graph.name in {"model_q4f16.onnx", "model_q8f16.onnx"}:
            options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_BASIC
        cpu = "CPUExecutionProvider"
        dml = "DmlExecutionProvider"
        if self._use_acceleration and dml in ort.get_available_providers():
            options.enable_mem_pattern = False
            options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
            try:
                session = ort.InferenceSession(str(graph), sess_options=options, providers=[dml, cpu])
                if not self._allow_cpu_fallback:
                    if dml not in session.get_providers():
                        raise KokoroUnavailable("Kokoro DirectML could not start")
                    session.disable_fallback()
                return session
            except Exception:
                if not self._allow_cpu_fallback:
                    raise
        return ort.InferenceSession(str(graph), sess_options=options, providers=[cpu])

    def voices(self) -> list[str]:
        with self._lock:
            self.load()
            return sorted(self._voices)

    def _synthesize_chunk(self, phonemes: str, voice: str, speed: float) -> Any:
        tokens = [self._vocab[character] for character in phonemes if character in self._vocab]
        if not tokens:
            raise KokoroUnavailable("Kokoro tokenizer returned no supported phonemes")
        if len(tokens) > 510:
            raise KokoroUnavailable("Kokoro ONNX phoneme context exceeds 510 tokens")
        styles = self._voices[voice]
        style = styles[min(len(tokens), len(styles) - 1)]
        inputs = {
            "input_ids": np.asarray([[0, *tokens, 0]], dtype=np.int64),
            "style": np.asarray(style, dtype=np.float32),
            "speed": np.asarray([speed], dtype=np.float32),
        }
        try:
            return self._session.run(None, inputs)[0]
        except Exception:
            if not self._allow_cpu_fallback or "DmlExecutionProvider" not in self._session.get_providers():
                raise
            self._session.set_providers(["CPUExecutionProvider"])
            return self._session.run(None, inputs)[0]

    def unload(self) -> None:
        with self._lock:
            self._session = None
            self._vocab = {}
            self._voices = {}
            self._phonemizer = None
        gc.collect()


class KokoroPytorchRuntime(_KokoroRuntime):
    def __init__(self, model_dir: Path, *, device: str = "cpu") -> None:
        super().__init__(model_dir)
        self.device = device
        self._model = None
        self._torch = None
        self._voice_paths: dict[str, Path] = {}
        self._voice_cache: dict[str, Any] = {}

    @property
    def loaded(self) -> bool:
        return self._model is not None

    def load(self) -> None:
        with self._lock:
            if self.loaded:
                return
            config = self.model_dir / "config.json"
            models = sorted(self.model_dir.rglob("*.pth"))
            voices = sorted(self.model_dir.rglob("voices/*.pt"))
            if len(models) != 1 or not config.is_file() or not voices:
                raise KokoroUnavailable("Kokoro PyTorch requires config.json, one .pth model, and voices")
            try:
                import torch
                KModel = _official_kmodel()
                model = KModel(
                    repo_id="hexgrad/Kokoro-82M", config=str(config), model=str(models[0]),
                ).to(self.device).eval()
            except Exception as error:
                raise KokoroUnavailable(f"Kokoro PyTorch could not load: {error}") from error
            self._torch = torch
            self._model = model
            self._voice_paths = {path.stem: path for path in voices}
            self._phonemizer = KokoroPhonemizer()

    def voices(self) -> list[str]:
        with self._lock:
            self.load()
            return sorted(self._voice_paths)

    def _voice(self, name: str):
        value = self._voice_cache.get(name)
        if value is None:
            value = self._torch.load(self._voice_paths[name], map_location="cpu", weights_only=True)
            self._voice_cache[name] = value
        return value

    def _synthesize_chunk(self, phonemes: str, voice: str, speed: float) -> Any:
        pack = self._voice(voice)
        index = min(len(phonemes), len(pack)) - 1
        with self._torch.inference_mode():
            audio = self._model(phonemes, pack[index], speed)
        return audio.detach().float().cpu().numpy()

    def unload(self) -> None:
        with self._lock:
            self._model = None
            self._torch = None
            self._voice_paths = {}
            self._voice_cache = {}
            self._phonemizer = None
        gc.collect()
