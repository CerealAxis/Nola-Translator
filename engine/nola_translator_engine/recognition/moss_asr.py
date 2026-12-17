"""MOSS-Transcribe-Diarize adapters for Nola's 16 kHz speech recognizer."""

from __future__ import annotations

import json
from pathlib import Path
import re
from threading import RLock

import numpy as np

from ..compute import cpu_threads, release_device_cache, resolve_dtype
from ..models.manager import ModelManager
from ..models.workspace_catalog import MOSS_ASR_PYTORCH
from ..translation.onnx_causal import open_onnx_session
from .whisper_onnx import _log_mel


def _transcript(text: str) -> str:
    # Nola aligns speech segments itself. Strip only MOSS timing and speaker markers.
    return " ".join(re.sub(r"\[(?:S\d+|\d+(?:\.\d+)?)\]", " ", text).split())


class MossAsrRuntime:
    def __init__(self, model_dir: Path, *, device="cpu", threads=0):
        self.root = model_dir
        self.device = device or "cpu"
        self.threads = threads
        self._lock = RLock()
        self._model = self._processor = None

    @property
    def loaded(self):
        return self._model is not None

    def describe(self):
        return f"MOSS/PyTorch/{self.device}" if self.loaded else "unloaded"

    def load(self):
        with self._lock:
            if self.loaded:
                return
            import torch
            from transformers import AutoModelForCausalLM, AutoProcessor
            from ..translation.transformers_causal import load_verified_model

            # Only the pinned OpenMOSS implementation may execute as a custom model.
            for item in MOSS_ASR_PYTORCH.files:
                if item.path.endswith((".py", ".json", ".jinja")):
                    ModelManager._verify_file(self.root / item.path, item)
            torch.set_num_threads(cpu_threads(self.threads))
            processor = AutoProcessor.from_pretrained(str(self.root), local_files_only=True, trust_remote_code=True)
            model = load_verified_model(AutoModelForCausalLM, self.root, trust_remote_code=True,
                                        dtype=resolve_dtype(self.device, "auto"), attn_implementation="sdpa")
            self._model = model.to(self.device).eval()
            self._processor = processor

    def _decode(self, audio):
        import torch

        prompt = ("请将音频转写为文本，每一段需以起始时间戳和说话人编号（[S01]、[S02]、[S03]…）开头，"
                  "正文为对应的语音内容，并在段末标注结束时间戳，以清晰标明该段语音范围。")
        messages = [{"role": "user", "content": [{"type": "audio"}, {"type": "text", "text": prompt}]}]
        processor = self._processor
        text = processor.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
        with torch.inference_mode():
            inputs = processor(text=text, audio=[audio], return_tensors="pt").to(self.device)
            tokens = self._model.generate(**inputs, max_new_tokens=2048, do_sample=False)
        return processor.tokenizer.decode(tokens[0, inputs["input_ids"].shape[1]:], skip_special_tokens=True)

    def transcribe(self, samples, *, prefix=None, language=None):
        audio = np.asarray(samples, dtype=np.float32).reshape(-1)
        if not audio.size:
            return "", language
        with self._lock:
            self.load()
            return _transcript(self._decode(audio)), language

    def wait_idle(self):
        with self._lock:
            pass

    def unload(self):
        with self._lock:
            self._model = self._processor = None
            release_device_cache(self.device)


class MossOnnxRuntime(MossAsrRuntime):
    """Moonbox INT4 export with separate audio, token embedding and decoder graphs."""

    def describe(self):
        return "MOSS/ONNX/CPU" if self.loaded else "unloaded"

    def load(self):
        with self._lock:
            if self.loaded:
                return
            from tokenizers import Tokenizer

            import onnxruntime as ort

            def session_options():
                options = ort.SessionOptions()
                options.intra_op_num_threads = cpu_threads(self.threads or 4)
                options.add_session_config_entry("session.intra_op.allow_spinning", "0")
                return options

            root = self.root / "int4"
            self.config = json.loads((root / "config.json").read_text(encoding="utf-8"))
            self._processor = Tokenizer.from_file(str(root / "tokenizer.json"))
            self.encoder = open_onnx_session(root / "audio_encoder.onnx", requested="cpu", options_factory=session_options)
            self.embed = open_onnx_session(root / "embed.onnx", requested="cpu", options_factory=session_options)
            self._model = open_onnx_session(root / "decoder.onnx", requested="cpu", options_factory=session_options)

    def _decode(self, audio):
        config = self.config
        tokenizer = self._processor
        chunks = []
        for start in range(0, len(audio), 480000):
            window = audio[start:start + 480000]
            features = self.encoder.run(None, {"input_features": _log_mel(window, 80)})[0]
            chunks.append(features[0, :(len(window) + 1279) // 1280])
        audio_vectors = np.concatenate(chunks)

        # This export interleaves a time marker every 25 audio tokens (two seconds).
        audio_id = config["audio_token_id"]
        ids = tokenizer.encode(config["prefix"], add_special_tokens=False).ids
        for index in range(1, len(audio_vectors) + 1):
            ids.append(audio_id)
            if index % 25 == 0:
                ids.extend(tokenizer.encode(str(2 * (index // 25)), add_special_tokens=False).ids)
        suffix = config["suffix"].replace("{prompt}", config["prompt"])
        ids.extend(tokenizer.encode(suffix, add_special_tokens=False).ids)
        tokens = np.asarray([ids], dtype=np.int64)
        vectors = self.embed.run(None, {"input_ids": tokens})[0]
        vectors[tokens == audio_id] = audio_vectors
        decoder = self._model
        feeds = {}
        embedding_dtype = np.float32
        for node in decoder.get_inputs():
            dtype = np.float16 if node.type == "tensor(float16)" else np.float32
            if node.name.startswith("past_key_values."):
                feeds[node.name] = np.empty((1, node.shape[1], 0, node.shape[3]), dtype=dtype)
            elif node.name == "inputs_embeds":
                embedding_dtype = dtype
        outputs = [node.name for node in decoder.get_outputs()]
        generated = []
        for step in range(config["max_new_tokens"]):
            feeds["inputs_embeds"] = vectors.astype(embedding_dtype, copy=False)
            feeds["attention_mask"] = np.ones((1, len(ids) + step), dtype=np.int64)
            result = dict(zip(outputs, decoder.run(None, feeds)))
            token = int(result["logits"][0, -1].argmax())
            if token in config["eos_token_id"]:
                break
            generated.append(token)
            for key, value in result.items():
                if key.startswith("present."):
                    feeds[key.replace("present.", "past_key_values.")] = value
            vectors = self.embed.run(None, {"input_ids": np.array([[token]], dtype=np.int64)})[0]
        return tokenizer.decode(generated, skip_special_tokens=True)

    def unload(self):
        with self._lock:
            self.encoder = self.embed = self._model = self._processor = None
