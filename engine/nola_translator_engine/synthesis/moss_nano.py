"""OpenMOSS Nano ONNX prefill, frame sampling and audio decoding."""

import json
from threading import RLock

import numpy as np


class MossNanoRuntime:
    def __init__(self, root):
        self.root = root
        self._lock = RLock()
        self.sessions = {}

    def load(self):
        with self._lock:
            if self.sessions:
                return
            import onnxruntime as ort
            import sentencepiece

            manifest = json.loads((self.root / "browser_poc_manifest.json").read_text(encoding="utf-8"))
            self.prompts = manifest["prompt_templates"]
            self.codes = {item["voice"]: item["prompt_audio_codes"] for item in manifest["builtin_voices"]}
            self.config = manifest["tts_config"]
            self.max_frames = manifest["generation_defaults"]["max_new_frames"]
            self.tokenizer = sentencepiece.SentencePieceProcessor(model_file=str(self.root / "tokenizer.model"))
            options = ort.SessionOptions()
            options.intra_op_num_threads = 4
            self.sessions = {
                key: ort.InferenceSession(str(self.root / (file + ".onnx")), sess_options=options,
                                          providers=["CPUExecutionProvider"])
                for key, file in (("prefill", "moss_tts_prefill"), ("step", "moss_tts_decode_step"),
                                  ("frame", "moss_tts_local_fixed_sampled_frame"),
                                  ("decode", "moss_audio_tokenizer_decode_full"))
            }

    def voices(self):
        return list(self.codes)

    def unload(self):
        with self._lock:
            self.sessions.clear()
            self.tokenizer = None

    def _generate(self, tokens, voice):
        cfg = self.config
        n = cfg["n_vq"]
        pad = [cfg["audio_pad_token_id"]] * n
        prefix = self.prompts["user_prompt_prefix_token_ids"] + [cfg["audio_start_token_id"]]
        suffix = ([cfg["audio_end_token_id"]] + self.prompts["user_prompt_after_reference_token_ids"]
                  + tokens + self.prompts["assistant_prompt_prefix_token_ids"] + [cfg["audio_start_token_id"]])
        rows = ([[token, *pad] for token in prefix]
                + [[cfg["audio_user_slot_token_id"], *frame] for frame in self.codes[voice]]
                + [[token, *pad] for token in suffix])
        length = len(rows)
        hidden, *cache = self.sessions["prefill"].run(None, {
            "input_ids": np.asarray([rows], dtype=np.int32),
            "attention_mask": np.ones((1, length), dtype=np.int32),
        })
        step = self.sessions["step"]
        cache_names = [item.name for item in step.get_inputs()[2:]]
        seen = np.zeros((1, n, cfg["audio_codebook_sizes"][0]), dtype=np.int32)
        rng = np.random.default_rng()
        frames = []
        for _ in range(self.max_frames):
            more, codes = self.sessions["frame"].run(None, {
                "global_hidden": hidden[:, -1], "repetition_seen_mask": seen,
                "assistant_random_u": rng.random(1, dtype=np.float32),
                "audio_random_u": rng.random((1, n), dtype=np.float32),
            })
            if not more.item():
                break
            frames.append(codes[0])
            seen[0, np.arange(n), codes[0]] = 1
            hidden, *cache = step.run(None, {
                "input_ids": np.asarray([[[cfg["audio_assistant_slot_token_id"], *codes[0]]]], dtype=np.int32),
                "past_valid_lengths": np.asarray([length], dtype=np.int32),
                **dict(zip(cache_names, cache, strict=True)),
            })
            length += 1
        if not frames:
            raise ValueError("MOSS-TTS returned no audio frames")
        audio, lengths = self.sessions["decode"].run(None, {
            "audio_codes": np.asarray([frames], dtype=np.int32),
            "audio_code_lengths": np.asarray([len(frames)], dtype=np.int32),
        })
        return audio[0, :, :int(lengths.item())].mean(axis=0)

    def synthesize_data_uri(self, text, *, voice=None, language="auto", speed=None, volume=None):
        from ..local_call import encode_audio, split_crisp_tts_text

        with self._lock:
            self.load()
            voice = voice or {"en": "Ava", "ja": "Saki"}.get(language, "Junhao")
            if voice not in self.codes:
                raise ValueError("Unknown MOSS-TTS voice")
            audio = np.concatenate([self._generate(self.tokenizer.encode(chunk), voice)
                                    for chunk in split_crisp_tts_text(text, max_chars=80)])
            if speed and speed != 1:
                audio = np.interp(np.arange(0, len(audio), speed), np.arange(len(audio)), audio)
            return encode_audio(audio if volume is None else audio * volume, 48000)
