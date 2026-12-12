"""Offline CAM++ speaker embeddings for 1.5-second mono 16 kHz windows."""

from __future__ import annotations

import asyncio
import logging
from collections import deque
from hashlib import file_digest
from pathlib import Path
from uuid import uuid4

import numpy as np

from ..audio.resample import TARGET_SAMPLE_RATE

_WINDOW_SAMPLES = 24_000
_MATCH_SAMPLES = 2 * TARGET_SAMPLE_RATE
_BUFFER_SAMPLES = 30 * TARGET_SAMPLE_RATE
_MODEL = Path(__file__).with_name("speaker_campplus.onnx")
_MODEL_SHA256 = "5d623e283b10fe27cd356e62868f567471c8071a177fb7549becaca97ebe2262"


class SpeakerInstallationError(RuntimeError):
    """Bundled model or its CPU runtime is missing or invalid."""


class SpeakerEmbedder:
    def __init__(self) -> None:
        try:
            import kaldi_native_fbank as kaldi
            import onnxruntime as ort

            with _MODEL.open("rb") as model:
                if file_digest(model, "sha256").hexdigest() != _MODEL_SHA256:
                    raise ValueError("CAM++ model checksum mismatch")
            options = ort.SessionOptions()
            options.intra_op_num_threads = 1
            self._session = ort.InferenceSession(
                str(_MODEL), sess_options=options, providers=["CPUExecutionProvider"]
            )
        except Exception as error:
            raise SpeakerInstallationError("Bundled CAM++ speaker model could not be loaded") from error

        self._kaldi = kaldi
        self._options = kaldi.FbankOptions()
        self._options.frame_opts.dither = 0.0
        self._options.mel_opts.num_bins = 80
        self._options.energy_floor = 1.0

    def _features(self, samples: np.ndarray) -> np.ndarray:
        fbank = self._kaldi.OnlineFbank(self._options)
        fbank.accept_waveform(TARGET_SAMPLE_RATE, samples)
        fbank.input_finished()
        features = np.stack([fbank.get_frame(index) for index in range(fbank.num_frames_ready)])
        return features - features.mean(axis=0, keepdims=True)

    def embed(self, samples: np.ndarray) -> np.ndarray | None:
        if samples.ndim != 1 or samples.size < _WINDOW_SAMPLES:
            return None
        window = np.asarray(samples[-_WINDOW_SAMPLES:], dtype=np.float32)
        if not np.isfinite(window).all() or not np.any(window):
            return None
        features = self._features(window)
        embedding, = self._session.run(["embedding"], {"features": features[None]})
        vector = embedding[0]
        norm = np.linalg.norm(vector)
        if not np.isfinite(norm) or norm == 0:
            return None
        return vector / norm


class SpeakerTracker:
    def __init__(self, emit) -> None:
        self.embedder = SpeakerEmbedder()
        self.emit = emit
        self.profiles: dict[str, np.ndarray] = {}
        self.last_speaker: str | None = None
        self.revision = 0

    async def identify(self, samples: np.ndarray, span: dict, segment_id: str) -> str | None:
        if samples.size < _MATCH_SAMPLES:
            return None

        def embeddings():
            return (
                self.embedder.embed(samples[-_MATCH_SAMPLES:-8_000]),
                self.embedder.embed(samples[-_WINDOW_SAMPLES:]),
            )

        first, second = await asyncio.to_thread(embeddings)
        if first is None or second is None:
            return None
        similarity = float(first @ second)
        if similarity < 0.75:
            return None
        scores = sorted(
            ((min(float(first @ profile), float(second @ profile)), key)
             for key, profile in self.profiles.items()), reverse=True,
        )
        if scores and scores[0][0] >= 0.75:
            if len(scores) > 1 and scores[0][0] - scores[1][0] < 0.08:
                return None
            confidence, speaker_id = scores[0]
            average = self.profiles[speaker_id] * 3 + second
            self.profiles[speaker_id] = average / np.linalg.norm(average)
        elif (not scores or scores[0][0] < 0.45) and len(self.profiles) < 32:
            speaker_id = str(uuid4())
            self.profiles[speaker_id] = second
            confidence = similarity
        else:
            return None

        if speaker_id != self.last_speaker:
            self.last_speaker = speaker_id
            self.revision += 1
            self.emit("speaker_changed", {
                "speaker_id": speaker_id, "segment_id": segment_id,
                "speaker_metadata_revision": self.revision, "source": "local",
                "confidence": min(1.0, confidence), "span": span,
            })
        return speaker_id


class BufferedSpeakerTracker:
    """Match a remote transcript's finalized audio span against recent captured samples."""

    def __init__(self, emit) -> None:
        self.emit = emit
        self.tracker: SpeakerTracker | None = None
        self.frames: deque[tuple[int, np.ndarray]] = deque()
        self.lock = asyncio.Lock()
        self.unavailable = False

    @property
    def revision(self) -> int:
        return self.tracker.revision if self.tracker else 0

    def append(self, start: int, samples: np.ndarray) -> None:
        if self.unavailable:
            return
        if self.frames and self.frames[-1][0] + self.frames[-1][1].size != start:
            self.frames.clear()
        self.frames.append((start, samples))
        cutoff = start + samples.size - _BUFFER_SAMPLES
        while self.frames and self.frames[0][0] + self.frames[0][1].size <= cutoff:
            self.frames.popleft()

    async def identify(self, span: dict, segment_id: str) -> str | None:
        if self.unavailable or span["end_sample"] - span["start_sample"] < _MATCH_SAMPLES:
            return None
        end = span["end_sample"]
        start = end - _MATCH_SAMPLES
        frames = []
        for offset, samples in reversed(self.frames):
            if offset >= end:
                continue
            if offset + samples.size < end:
                return None
            frame_start = max(start, offset)
            frames.append(samples[frame_start - offset:end - offset])
            end = frame_start
            if end == start:
                break
        if end != start:
            return None

        async with self.lock:
            if self.unavailable:
                return None
            try:
                if self.tracker is None:
                    self.tracker = await asyncio.to_thread(SpeakerTracker, self.emit)
                return await self.tracker.identify(np.concatenate(frames[::-1]), span, segment_id)
            except Exception:
                self.unavailable = True
                self.frames.clear()
                logging.getLogger(__name__).warning("Local speaker identification unavailable for this session", exc_info=True)
                return None


async def _identify_video_segments() -> None:
    import json
    import sys

    directory = Path(sys.argv[1])
    spans = json.loads((directory / "spans.json").read_text(encoding="utf-8"))
    tracker = SpeakerTracker(lambda *_: None)
    numbers: dict[str, int] = {}
    labels = []
    with (directory / "source.pcm").open("rb") as audio:
        for index, span in enumerate(spans):
            start = round(span["start"] * TARGET_SAMPLE_RATE)
            end = round(span["end"] * TARGET_SAMPLE_RATE)
            audio.seek(start * 2)
            samples = np.fromfile(audio, dtype="<i2", count=end - start).astype(np.float32) / 32768
            speaker = await tracker.identify(samples, span, str(index))
            labels.append(numbers.setdefault(speaker, len(numbers) + 1) if speaker else None)
    print(json.dumps(labels))


if __name__ == "__main__":
    asyncio.run(_identify_video_segments())
