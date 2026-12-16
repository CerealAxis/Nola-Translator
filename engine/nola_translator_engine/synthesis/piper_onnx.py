"""Thread-safe Piper ONNX synthesis over the pinned local voice files."""
from __future__ import annotations

import base64
import gc
import io
import json
import math
from pathlib import Path
import shutil
import tarfile
from tempfile import TemporaryDirectory
import threading
from typing import Any
import wave

import numpy as np

from ..backend.gateway.operations import SynthesisChunk, SynthesisResult
from ..models.speech_vision_expansion_catalog import PIPER_G2PW_ARCHIVE, PIPER_G2PW_TOKENIZER_FILES
from ..optional_components import PIPER, PIPER_CHINESE, PIPER_JAPANESE, activate_component
from ..recognition.base import ModelUnavailable
from ..translation.onnx_causal import open_onnx_session


_G2PW_FILES = {"g2pw.onnx": 159_287_362, "POLYPHONIC_CHARS.txt": 102_449, "MONOPHONIC_CHARS.txt": 120_779}
_PINYIN_CACHE_DIR = ".nola-pinyin"
_G2PW_CONFIG = "from pathlib import Path\nmodel_source = str(Path(__file__).resolve().parents[2])\n"


class PiperOnnxUnavailable(ModelUnavailable):
    pass


class PiperOnnxRuntime:
    def __init__(self, model_dir: Path, *, use_acceleration: bool = True, allow_cpu_fallback: bool = True) -> None:
        self.model_dir = Path(model_dir)
        self._requested_provider = "auto" if use_acceleration else "cpu"
        self._allow_cpu_fallback = allow_cpu_fallback
        self._voice = None
        self._synthesis_config = None
        self._lock = threading.RLock()

    @property
    def loaded(self) -> bool:
        return self._voice is not None

    @property
    def execution_backend(self) -> str:
        return self._voice.session.get_providers()[0] if self._voice is not None else "unloaded"

    def describe(self) -> str:
        return f"Piper ONNX/{self.execution_backend}" if self.loaded else "unloaded"

    def _files(self) -> tuple[Path, Path]:
        cache = self.model_dir / _PINYIN_CACHE_DIR
        models = sorted(path for path in self.model_dir.rglob("*.onnx") if cache not in path.parents)
        if len(models) != 1:
            raise PiperOnnxUnavailable(
                f"Piper ONNX 目录应包含一个模型，实际找到 {len(models)} 个：{self.model_dir}"
            )
        config = Path(f"{models[0]}.json")
        if not config.is_file():
            raise PiperOnnxUnavailable(f"缺少 Piper 音色配置：{config}")
        return models[0], config

    def _pinyin_assets(self) -> Path:
        archive = self.model_dir / PIPER_G2PW_ARCHIVE.path
        if not archive.is_file() or not all(
            (self.model_dir / entry.path).is_file() for entry in PIPER_G2PW_TOKENIZER_FILES
        ):
            raise PiperOnnxUnavailable("缺少 Piper 中文发音资源，请重新安装该音色。")
        cache = self.model_dir / _PINYIN_CACHE_DIR
        model = cache / "g2pW"
        config = model / "config.py"

        def prepared() -> bool:
            return all((model / name).is_file() for name in _G2PW_FILES) and (
                config.is_file() and config.read_text(encoding="utf-8") == _G2PW_CONFIG
            )

        if prepared():
            return cache

        cache.mkdir(exist_ok=True)
        with TemporaryDirectory(dir=cache) as temporary:
            staging = Path(temporary) / "g2pW"
            staging.mkdir()
            with tarfile.open(archive, "r:gz") as data:
                for name, size in _G2PW_FILES.items():
                    member = data.getmember(name)
                    if not member.isfile() or member.size != size:
                        raise PiperOnnxUnavailable(f"无效的 Piper 中文发音资源：{name}")
                    with data.extractfile(member) as source, (staging / name).open("wb") as target:
                        shutil.copyfileobj(source, target)
            # Piper's g2pW defaults match the pinned archive. Point its tokenizer at the model directory.
            (staging / "config.py").write_text(_G2PW_CONFIG, encoding="utf-8")
            try:
                staging.rename(model)
            except FileExistsError:
                if not prepared():
                    raise
        return cache

    def load(self) -> None:
        with self._lock:
            if self.loaded:
                return
            model, config = self._files()
            try:
                activate_component(PIPER)
                from piper import PiperVoice, SynthesisConfig
                from piper.config import PiperConfig
            except ImportError as error:
                raise PiperOnnxUnavailable("未安装 Piper ONNX 运行组件 piper-tts。") from error
            try:
                metadata = json.loads(config.read_text(encoding="utf-8"))
                if metadata.get("phoneme_type") == "japanese":
                    activate_component(PIPER_JAPANESE)
                    try:
                        import pyopenjtalk
                    except ModuleNotFoundError as error:
                        raise PiperOnnxUnavailable("请在「模型管理」中安装日语 Piper 音色，以补齐发音词典。") from error
                if metadata.get("phoneme_type") == "pinyin":
                    activate_component(PIPER_CHINESE)
                download_dir = self._pinyin_assets() if metadata.get("phoneme_type") == "pinyin" else self.model_dir
                self._voice = PiperVoice(
                    config=PiperConfig.from_dict(metadata),
                    session=open_onnx_session(
                        model, requested=self._requested_provider, allow_cpu_fallback=self._allow_cpu_fallback,
                    ),
                    download_dir=download_dir,
                )
                self._synthesis_config = SynthesisConfig
            except Exception as error:
                self._voice = None
                self._synthesis_config = None
                raise PiperOnnxUnavailable(f"Piper 无法加载音色 {model}：{error}") from error

    def voices(self) -> list[str]:
        with self._lock:
            self.load()
            mapping = getattr(self._voice.config, "speaker_id_map", {})
            return sorted(str(name) for name in mapping)

    def _speaker_id(self, voice: str | None) -> int | None:
        mapping = getattr(self._voice.config, "speaker_id_map", {})
        if voice:
            if voice not in mapping:
                raise ValueError("Selected voice is not provided by this Piper model")
            return int(mapping[voice])
        if int(getattr(self._voice.config, "num_speakers", 1)) > 1:
            return int(getattr(self._voice.config, "default_speaker_id", 0))
        return None

    @staticmethod
    def _finite(value: float | None, name: str, *, allow_zero: bool = False) -> float | None:
        if value is None:
            return None
        number = float(value)
        if not math.isfinite(number) or number < 0 or not allow_zero and number == 0:
            qualifier = "non-negative" if allow_zero else "positive"
            raise ValueError(f"Piper {name} must be a finite {qualifier} number")
        return number

    def synthesize(
        self,
        text: str,
        *,
        voice: str | None = None,
        speed: float | None = None,
        volume: float | None = None,
    ) -> SynthesisResult:
        if not isinstance(text, str) or not text.strip():
            raise ValueError("Speech synthesis text is empty")
        speed = self._finite(speed, "speed")
        volume = self._finite(volume, "volume", allow_zero=True)
        with self._lock:
            self.load()
            config = self._synthesis_config(
                speaker_id=self._speaker_id(voice),
                length_scale=None if speed is None else 1.0 / speed,
                volume=1.0 if volume is None else volume,
            )
            try:
                audio_chunks = list(self._voice.synthesize(text, syn_config=config))
            except Exception as error:
                raise PiperOnnxUnavailable(f"Piper 合成失败：{error}") from error
            if not audio_chunks:
                raise PiperOnnxUnavailable("Piper 未返回音频。")
            result: list[SynthesisChunk] = []
            sample_rate: int | None = None
            for seq, chunk in enumerate(audio_chunks):
                rate = int(chunk.sample_rate)
                channels = int(chunk.sample_channels)
                if not 8_000 <= rate <= 192_000 or channels != 1 or int(chunk.sample_width) != 2:
                    raise PiperOnnxUnavailable("Piper 返回了不受支持的音频格式。")
                if sample_rate is not None and rate != sample_rate:
                    raise PiperOnnxUnavailable("Piper 在同一次合成中返回了不同采样率。")
                sample_rate = rate
                samples = np.asarray(chunk.audio_float_array, dtype=np.float32).reshape(-1)
                if not samples.size or not np.isfinite(samples).all():
                    raise PiperOnnxUnavailable("Piper 返回了无效音频。")
                pcm = np.rint(np.clip(samples, -1, 32767 / 32768) * 32768).astype("<i2").tobytes()
                result.append(SynthesisChunk(pcm, rate, channels, seq=seq))
            result[-1].terminal = True
            return SynthesisResult(result, voices=self.voices(), sample_rate=sample_rate or 24_000)

    def synthesize_wav(self, text: str, **kwargs: Any) -> bytes:
        result = self.synthesize(text, **kwargs)
        output = io.BytesIO()
        with wave.open(output, "wb") as target:
            target.setnchannels(result.chunks[0].channels)
            target.setsampwidth(2)
            target.setframerate(result.sample_rate)
            for chunk in result.chunks:
                target.writeframes(chunk.pcm)
        return output.getvalue()

    def synthesize_data_uri(self, text: str, **kwargs: Any) -> str:
        return "data:audio/wav;base64," + base64.b64encode(self.synthesize_wav(text, **kwargs)).decode("ascii")

    def wait_idle(self) -> None:
        with self._lock:
            pass

    def unload(self) -> None:
        with self._lock:
            self._voice = None
            self._synthesis_config = None
        gc.collect()

