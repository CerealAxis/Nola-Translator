"""Multilingual Whisper encoder and merged decoder from Optimum ONNX exports."""

import json
from pathlib import Path
from threading import RLock

import numpy as np

from ..translation.onnx_causal import open_onnx_session


def _log_mel(samples, bins):
    # Whisper uses a 30 s window and area-normalized Slaney filters at 16 kHz.
    audio = np.pad(samples, (0, 480000 - len(samples)))
    frames = np.lib.stride_tricks.sliding_window_view(np.pad(audio, 200, mode="reflect"), 400)[::160][:-1]
    spectrum = np.abs(np.fft.rfft(frames * np.hanning(401)[:-1], axis=1)) ** 2
    mel = np.linspace(0, 15 + np.log(8) * 27 / np.log(6.4), bins + 2)
    hz = np.where(mel < 15, mel * (200 / 3), 1000 * np.exp((mel - 15) * np.log(6.4) / 27))
    slopes = np.subtract.outer(hz, np.fft.rfftfreq(400, 1 / 16000))
    widths = np.diff(hz)[:, None]
    filters = np.maximum(0, np.minimum(-slopes[:-2] / widths[:-1], slopes[2:] / widths[1:]))
    filters *= 2 / (hz[2:] - hz[:-2])[:, None]
    log = np.log10(np.maximum(filters @ spectrum.T, 1e-10))
    return ((np.maximum(log, log.max() - 8) + 4) / 4)[None].astype(np.float32)


class WhisperOnnxRuntime:
    def __init__(self, model_dir: Path):
        self.root = model_dir
        self._lock = RLock()
        self.encoder = self.decoder = self.tokenizer = None

    @property
    def loaded(self):
        return self.decoder is not None

    def describe(self):
        return "Whisper/ONNX/CPU" if self.loaded else "unloaded"

    def load(self):
        with self._lock:
            if self.loaded:
                return
            from tokenizers import Tokenizer

            self.config = json.loads((self.root / "generation_config.json").read_text(encoding="utf-8"))
            self.bins = json.loads((self.root / "config.json").read_text(encoding="utf-8"))["num_mel_bins"]
            self.tokenizer = Tokenizer.from_file(str(self.root / "tokenizer.json"))
            self.encoder = open_onnx_session(self.root / "onnx/encoder_model_quantized.onnx", requested="cpu")
            self.decoder = open_onnx_session(self.root / "onnx/decoder_model_merged_quantized.onnx", requested="cpu")

    def _decode(self, audio, language):
        config = self.config
        features = self.encoder.get_inputs()[0]
        hidden = self.encoder.run(None, {features.name: _log_mel(audio, self.bins)})[0]
        feeds = {"encoder_hidden_states": hidden}
        for node in self.decoder.get_inputs():
            if node.name.startswith("past_key_values."):
                feeds[node.name] = np.empty((1, node.shape[1], 0, node.shape[3]), dtype=np.float32)
        outputs = [node.name for node in self.decoder.get_outputs()]

        def step(ids, cached):
            feeds["input_ids"] = np.array([ids], dtype=np.int64)
            feeds["use_cache_branch"] = np.array([cached])
            result = dict(zip(outputs, self.decoder.run(None, feeds)))
            for key, value in result.items():
                if key.startswith("present.") and (not cached or ".decoder." in key):
                    feeds[key.replace("present.", "past_key_values.")] = value
            return result["logits"][0, -1]

        languages = config["lang_to_id"]
        start = config["decoder_start_token_id"]
        code = {"zh-Hant": "zh", "zh-Hans": "zh", "jv": "jw", "fil": "tl"}.get(language, language)
        lang_id = languages.get(f"<|{code}|>")
        if lang_id is None:
            scores = step([start], False)
            lang_id = max(languages.values(), key=lambda i: scores[i])
            code = next(tag[2:-2] for tag, value in languages.items() if value == lang_id)
        scores = step([start, lang_id, config["task_to_id"]["transcribe"], config["no_timestamps_token_id"]], False)
        scores[config.get("begin_suppress_tokens") or []] = -np.inf
        tokens = []
        for _ in range(444):
            scores[config.get("suppress_tokens") or []] = -np.inf
            scores[start:] = -np.inf
            token = int(scores.argmax())
            if token == config["eos_token_id"]:
                break
            tokens.append(token)
            scores = step([token], True)
        return self.tokenizer.decode(tokens, skip_special_tokens=True).strip(), code

    def transcribe(self, samples, *, prefix=None, language=None):
        audio = np.asarray(samples, dtype=np.float32).reshape(-1)
        with self._lock:
            self.load()
            parts = []
            for offset in range(0, len(audio), 480000):
                text, language = self._decode(audio[offset:offset + 480000], language)
                if text:
                    parts.append(text)
            return " ".join(parts), language

    def wait_idle(self):
        with self._lock:
            pass

    def unload(self):
        with self._lock:
            self.encoder = self.decoder = self.tokenizer = None
