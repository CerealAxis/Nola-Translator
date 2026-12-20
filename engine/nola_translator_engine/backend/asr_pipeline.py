"""Windowed ASR over canonical PCM, with separate hypotheses and commits."""

import asyncio
from collections import OrderedDict, deque
from dataclasses import dataclass, field, replace
from time import monotonic
from uuid import uuid4

import numpy as np

from ..audio.resample import AudioFrame
from ..recognition.base import create_cloud_recognizer
from ..recognition.speaker import BufferedSpeakerTracker, SpeakerInstallationError, SpeakerTracker
from ..recognition.volume_gate import SileroVadSegmenter
from .gateway.capabilities import CallContext, GatewayError, GatewayErrorCode, Operation
from .gateway.gateway import MatchRequest
from .gateway.operations import AsrObservation
from .latency import unix_ms
from .text_processing import scene_hotwords
from .source_agreement import SourceAgreement


@dataclass
class _CloudSegment:
    segment_id: str
    index: int
    agreement: SourceAgreement = field(default_factory=SourceAgreement)
    boundary_reported: bool = False


class CloudAsrPipeline:
    def __init__(self, session, config, emit, *, latency_detection=False, observe=None):
        self.session = session
        self.emit = emit
        self.final_only = config.recognitionProvider in ("minimax", "deepseek")
        self.latency_detection = latency_detection
        self.recognizer = create_cloud_recognizer(config, latency_detection=latency_detection)
        if observe is not None:
            self.recognizer.observe_call, self.recognizer.observe_wait = observe
        self.recognizer.on_update = self._update
        self.recognizer.on_error = self._on_error
        self.error = None
        self.segments = OrderedDict()
        self.index = 0
        self.end_sample = 0
        self.speakers = BufferedSpeakerTracker(emit) if session.owner in ("quick_interpret", "meeting") else None

    def _on_error(self, error):
        self.error = error

    def check(self):
        if self.error is not None:
            raise self.error

    async def prepare(self):
        if self.final_only:
            await asyncio.to_thread(self.recognizer.prepare)
        await self.recognizer.start()

    async def accept(self, frame, start_sample):
        self.check()
        self.end_sample = start_sample + frame.samples.size
        if self.speakers:
            self.speakers.append(start_sample, frame.samples)
        for update in await self.recognizer.accept(AudioFrame(frame.samples, start_sample / 16)):
            await self._update(update)

    async def finish(self):
        for update in await self.recognizer.flush(self.end_sample / 16):
            await self._update(update)
        self.check()

    async def close(self):
        await self.recognizer.close()

    async def _update(self, update):
        if self.final_only and not update.is_final:
            return
        segment = self.segments.get(update.segment_id)
        if segment is None:
            segment = _CloudSegment(str(uuid4()), self.index)
            self.segments[update.segment_id] = segment
            self.index += 1
            if len(self.segments) > 512:
                self.segments.popitem(last=False)
        segment_id, agreement = segment.segment_id, segment.agreement
        before = agreement.snapshot
        if before.committed:
            return
        if self.latency_detection and update.boundary_at_ms is not None and not segment.boundary_reported:
            segment.boundary_reported = True
            self.emit("latency_observation", {
                "kind": "segment_boundary", "at_ms": update.boundary_at_ms, "segment_id": segment_id,
            })
        after = agreement.commit(update.source_text) if update.is_final else agreement.observe(
            AsrObservation(update.source_text), self.end_sample,
        )
        if after is before:
            return
        start = max(0, round(update.started_at_ms * 16))
        end = max(start, self.end_sample if update.ended_at_ms is None else round(update.ended_at_ms * 16))
        span = {"start_sample": start, "end_sample": end}
        speaker_id = None
        if self.speakers and after.committed and after.text.strip() and update.ended_at_ms is not None:
            speaker_id = await self.speakers.identify(span, segment_id)
        payload = {
            "segment_id": segment_id, "utterance_id": segment_id, "segment_index": segment.index,
            "source_revision": after.revision, "text": after.text,
            "language": update.language or self.session.config.source_language,
            "audio_span": span,
            "speaker_id": speaker_id,
            "timing_quality": "estimated" if update.ended_at_ms is None else "segment",
        }
        self.session.source_revision_watermark += 1
        self.emit("source_text", {
            **payload, "text_state": "committed" if after.committed else "stable" if after.stable_end else "draft",
            "stable_end_offset": after.stable_end,
            "speaker_metadata_revision": self.speakers.revision if speaker_id else 0,
        })
        if after.committed:
            self.emit("source_committed", {
                **payload, "commit_id": segment_id, "boundary_reason": "model_final", "cutoff_sample": end,
            })


@dataclass(frozen=True)
class _FinalJob:
    segment: object
    reason: str
    flags: tuple[str, ...]
    agreement: SourceAgreement
    segment_id: str
    utterance_id: str
    segment_index: int
    language: str
    epoch: int


@dataclass(frozen=True)
class _PreviewJob:
    segment: object
    watermark: int
    agreement: SourceAgreement
    segment_id: str
    utterance_id: str
    segment_index: int
    language: str
    epoch: int
    segment_generation: int
    request_revision: int


class AsrPipeline:
    def __init__(self, session, gateway, emit, *, segmenter=None, latency_detection=False):
        self.scene = {
            "quick_interpret": "quick-interpret",
            "meeting": "game:voice" if getattr(session, "meeting_surface", None) == "game" else "meeting",
        }.get(getattr(session, "owner", None))
        self.session = session
        self.gateway = gateway
        self.emit = emit
        self.latency_detection = latency_detection
        game_voice = self.scene == "game:voice"
        self.gate = segmenter or SileroVadSegmenter(
            silence_end_ms=min(session.config.silence_end_ms, 700) if game_voice else session.config.silence_end_ms,
            max_segment_ms=min(session.config.max_segment_ms, 7000) if game_voice else session.config.max_segment_ms,
            prefer_quiet_split=game_voice,
        )
        self.segment_index = 0
        self.next_sample = None
        self.speakers = None
        self._final_jobs = deque()
        self._max_pending_finals = 8
        self._pending_preview = None
        self._preview_revision = 0
        self._segment_generation = 0
        self._wake = asyncio.Event()
        self._worker_task = None
        self._worker_error = None
        self._finishing = False
        self._closed = False
        self._speaker_boundary_ms = -1.0
        self._next_speaker_probe_ms = 0.0
        self._reset_segment()

    def _reset_segment(self, *, continue_utterance=False):
        self._segment_generation += 1
        self._preview_revision += 1
        self._pending_preview = None
        self.agreement = SourceAgreement()
        self.segment_id = str(uuid4())
        if not continue_utterance:
            self.utterance_id = self.segment_id
        self.last_preview = None
        self.language = self.session.config.source_language

    async def prepare(self):
        instance, lease, _, _ = await self.gateway.acquire(self._request())
        try:
            try:
                await asyncio.to_thread(self.gate.load)
            except Exception as error:
                raise GatewayError(
                    GatewayErrorCode.LOAD_FAILED, stage="vad",
                    message="Bundled voice activity detector could not be initialized",
                ) from error
            try:
                self.speakers = await asyncio.to_thread(SpeakerTracker, self.emit)
            except SpeakerInstallationError as error:
                raise GatewayError(
                    GatewayErrorCode.MODEL_INTEGRITY, stage="speaker",
                    message="Bundled speaker detector could not be initialized",
                ) from error
        finally:
            await self.gateway.release(instance, lease)

    def _request(self):
        config = self.session.config
        return MatchRequest(
            operation=Operation.TRANSCRIBE, source_language=config.source_language,
            model_id=config.pipeline.asr_model,
        )

    async def accept(self, frame, start_sample, *, allow_preview=True):
        self.check()
        if self._closed or self._finishing:
            return
        if self.next_sample is not None and self.next_sample != start_sample:
            for segment in self.gate.flush():
                self._queue_final(segment, "input_end", flags=("audio_gap",))
        self.next_sample = start_sample + frame.samples.size
        segments = await asyncio.to_thread(self.gate.accept, AudioFrame(frame.samples, start_sample / 16))
        if self._closed or self._finishing:
            return
        bounds = self.gate.current_bounds()
        for segment in segments:
            duration = segment.end_ms - segment.start_ms
            split = duration >= self.gate.max_segment_ms or (self.scene == "game:voice" and bounds is not None)
            reason = "forced_duration" if split else "hard_silence"
            self._queue_final(segment, reason)
        snapshot = self.agreement.snapshot
        stable_text = snapshot.text[:snapshot.stable_end]
        sentence_end = stable_text == snapshot.text and stable_text.endswith((".", "!", "?", "。", "！", "？"))
        # Prefer a short pause between callouts to a forced cut through a word.
        game_pause = self.scene == "game:voice" and bounds is not None and bounds[1] - bounds[0] >= 3000
        if game_pause or sentence_end:
            segment = self.gate.close_on_silence(300 if game_pause else 500)
            if segment is not None:
                self._queue_final(segment, "soft_silence_boundary")
            bounds = self.gate.current_bounds()
        if bounds and allow_preview and self.speakers and bounds[1] >= self._next_speaker_probe_ms:
            self._next_speaker_probe_ms = bounds[1] + 300
            if await self._split_on_speaker_change():
                bounds = self.gate.current_bounds()
        if not allow_preview:
            self._preview_revision += 1
            self._pending_preview = None
            return
        if allow_preview and bounds and bounds[1] - bounds[0] >= 500 and (
            self.last_preview is None or bounds[1] - self.last_preview >= 650
        ):
            segment = self.gate.current_segment()
            self.last_preview = bounds[1]
            self._pending_preview = _PreviewJob(
                segment=segment,
                watermark=round(bounds[1] * 16),
                agreement=self.agreement,
                segment_id=self.segment_id,
                utterance_id=self.utterance_id,
                segment_index=self.segment_index,
                language=self.language,
                epoch=self.session.epoch,
                segment_generation=self._segment_generation,
                request_revision=self._preview_revision,
            )
            self._wake_worker()

    async def _split_on_speaker_change(self) -> bool:
        candidate = self.gate.speaker_boundary(self._speaker_boundary_ms)
        if candidate is None:
            return False
        index, boundary_ms, previous, current = candidate
        self._speaker_boundary_ms = boundary_ms
        embedder = self.speakers.embedder
        first, second = await asyncio.to_thread(lambda: (embedder.embed(previous), embedder.embed(current)))
        # Require both an acoustic pause and a strong embedding disagreement.
        if first is None or second is None or float(first @ second) > 0.35:
            return False
        self._queue_final(self.gate.split_at_frame(index), "speaker_change")
        return True

    async def finish(self):
        if self._closed:
            return
        self._finishing = True
        self._preview_revision += 1
        self._pending_preview = None
        for segment in self.gate.flush():
            self._queue_final(segment, "input_end")
        self._wake_worker()
        if self._worker_task is not None:
            await self._worker_task
        self.check()

    async def close(self):
        """Fence and cancel outstanding inference during immediate session stop."""

        if self._closed:
            return
        self._closed = True
        self._segment_generation += 1
        self._preview_revision += 1
        self._pending_preview = None
        self._final_jobs.clear()
        task, self._worker_task = self._worker_task, None
        if task is not None and not task.done():
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass

    def check(self):
        """Surface background inference failures from the realtime consumer loop."""

        if self._worker_error is not None:
            raise self._worker_error
        task = self._worker_task
        if task is not None and task.done() and not task.cancelled():
            error = task.exception()
            if error is not None:
                self._worker_error = error
                raise error

    def _queue_final(self, segment, reason, *, flags=()):
        if len(self._final_jobs) >= self._max_pending_finals:
            error = GatewayError(
                GatewayErrorCode.RESOURCE_EXHAUSTED,
                stage="asr",
                message="final recognition queue is full",
                fatal_scope="session",
            )
            self._worker_error = error
            raise error
        self._final_jobs.append(_FinalJob(
            segment=segment,
            reason=reason,
            flags=tuple(flags),
            agreement=self.agreement,
            segment_id=self.segment_id,
            utterance_id=self.utterance_id,
            segment_index=self.segment_index,
            language=self.language,
            epoch=self.session.epoch,
        ))
        if self.latency_detection:
            self.emit("latency_observation", {
                "kind": "segment_boundary", "at_ms": unix_ms(), "segment_id": self.segment_id,
            })
        self.segment_index += 1
        self._reset_segment(continue_utterance=reason == "forced_duration")
        self._wake_worker()

    def _wake_worker(self):
        if self._closed or self._worker_error is not None:
            return
        if self._worker_task is None or self._worker_task.done():
            self._worker_task = asyncio.create_task(self._run_worker())
        self._wake.set()

    async def _run_worker(self):
        try:
            while not self._closed:
                if self._final_jobs:
                    await self._finalize(self._final_jobs[0])
                    if self._final_jobs:
                        self._final_jobs.popleft()
                    continue
                if self._pending_preview is not None and not self._finishing:
                    job, self._pending_preview = self._pending_preview, None
                    await self._run_preview(job)
                    continue
                if self._finishing:
                    return
                self._wake.clear()
                await self._wake.wait()
        except asyncio.CancelledError:
            raise
        except Exception as error:
            self._worker_error = error

    @staticmethod
    def _segment_failure(error):
        return error.code in (GatewayErrorCode.TIMEOUT, GatewayErrorCode.WORKER_EXITED) or (
            error.fatal_scope == "request" and error.code in (
                GatewayErrorCode.PROVIDER_ERROR, GatewayErrorCode.INVALID_INPUT, GatewayErrorCode.RESOURCE_EXHAUSTED,
            )
        )

    async def _run_preview(self, job):
        try:
            observation = await self._recognize(job.segment, 3, epoch=job.epoch)
        except GatewayError as error:
            if self._segment_failure(error):
                return
            raise
        if (
            self._closed
            or job.segment_generation != self._segment_generation
            or job.request_revision != self._preview_revision
            or job.epoch != self.session.epoch
        ):
            return
        previous = job.agreement.snapshot
        snapshot = job.agreement.observe(observation, job.watermark)
        language = job.language
        if observation.language and observation.language != language:
            language = observation.language
            if snapshot == previous:
                snapshot = job.agreement.snapshot = replace(snapshot, revision=snapshot.revision + 1)
        if snapshot != previous:
            self._publish(
                snapshot, self._span(job.segment), segment_id=job.segment_id,
                utterance_id=job.utterance_id, segment_index=job.segment_index,
                language=language,
            )

    async def _recognize(self, segment, timeout, *, epoch=None):
        samples = np.clip(segment.samples * 32768, -32768, 32767).astype("<i2")
        session = self.session
        scene = self.scene
        ctx = CallContext(
            Operation.TRANSCRIBE, str(uuid4()), session_id=session.session_id,
            hotwords=scene_hotwords(scene),
            pipeline_id=str(session.pipeline_id), epoch=session.epoch if epoch is None else epoch,
            deadline=monotonic() + timeout,
        )
        observation = await self.gateway.transcribe(
            ctx, audio=samples.tobytes(), language=session.config.source_language,
            request=self._request(),
        )
        if scene == "game:voice" and not any(char.isalnum() for char in observation.text):
            return replace(observation, text="", words=None)
        return observation

    async def _recognize_final(self, job):
        try:
            return await self._recognize(job.segment, 3, epoch=job.epoch)
        except GatewayError as error:
            if error.provider_code != "output_limit":
                if (error.code in (GatewayErrorCode.WORKER_EXITED, GatewayErrorCode.TIMEOUT)
                        and not job.agreement.snapshot.text.strip() and not self._finishing and len(self._final_jobs) == 1):
                    return await self._recognize(job.segment, 3, epoch=job.epoch)
                raise
            samples = job.segment.samples
            if len(samples) < 16000 or self._finishing or len(self._final_jobs) > 1:
                raise
        # Retry once at the quietest 20 ms near the middle, keeping the original caption span.
        start = len(samples) // 3
        frames = samples[start:start + start // 320 * 320].reshape(-1, 320)
        cut = start + int(np.argmin(np.mean(frames ** 2, axis=1))) * 320 + 160
        left = await self._recognize(replace(job.segment, samples=samples[:cut]), 3, epoch=job.epoch)
        right = await self._recognize(replace(job.segment, samples=samples[cut:]), 3, epoch=job.epoch)
        language = left.language or right.language or job.language
        joiner = "" if (language or "").split("-")[0] in ("zh", "ja", "yue") else " "
        return replace(left, text=joiner.join(filter(None, (left.text, right.text))), language=language, words=None)

    async def _finalize(self, job):
        try:
            observation = await self._recognize_final(job)
            text = observation.text
            language = observation.language or job.language
        except GatewayError as error:
            if not self._segment_failure(error):
                raise
            from ..debug_log import log_exception
            log_exception("backend", "recognition.segment.failed", error, segmentId=job.segment_id,
                          correlationId=error.correlation_id)
            text = job.agreement.snapshot.text
            language = job.language
            flag = "finalization_timeout" if error.code == GatewayErrorCode.TIMEOUT else "finalization_failed"
            job = replace(job, flags=(*job.flags, flag))
            if not text.strip():
                self.emit("error", {"error": {
                    "code": {GatewayErrorCode.TIMEOUT: "SOURCE_FINALIZE_TIMEOUT",
                             GatewayErrorCode.RESOURCE_EXHAUSTED: "RESOURCE_EXHAUSTED"}.get(error.code, "INTERNAL_ERROR"),
                    "stage": "asr", "scope": "task", "fatal": False,
                    "retryable": error.retryable, "correlation_id": error.correlation_id,
                    "segment_id": job.segment_id, "provider_code": error.provider_code,
                    "message_key": "pipeline.recognitionOutputLimit" if error.provider_code == "output_limit"
                    else f"gateway.{error.code.value}",
                }})
        span = self._span(job.segment)
        speaker_id = None
        if self.speakers and text.strip():
            speaker_id = await self.speakers.identify_live(job.segment.samples, span, job.segment_id)
        self._publish(
            job.agreement.commit(text), span,
            reason=job.reason if text.strip() else "empty_suppressed",
            flags=job.flags, speaker_id=speaker_id, segment_id=job.segment_id,
            utterance_id=job.utterance_id, segment_index=job.segment_index,
            language=language,
        )

    @staticmethod
    def _span(segment):
        return {"start_sample": round(segment.start_ms * 16), "end_sample": round(segment.end_ms * 16)}

    def _publish(
        self, snapshot, span, *, reason=None, flags=(), speaker_id=None,
        segment_id=None, utterance_id=None, segment_index=None, language=None,
    ):
        payload = {
            "segment_id": segment_id or self.segment_id,
            "utterance_id": utterance_id or self.utterance_id,
            "segment_index": self.segment_index if segment_index is None else segment_index,
            "source_revision": snapshot.revision,
            "text": snapshot.text, "language": language or self.language, "audio_span": span,
            "timing_quality": "segment", "quality_flags": flags,
            "speaker_id": speaker_id,
        }
        self.session.source_revision_watermark += 1
        state = "committed" if snapshot.committed else "stable" if snapshot.stable_end else "draft"
        self.emit("source_text", {
            **payload, "text_state": state, "stable_end_offset": snapshot.stable_end,
            "speaker_metadata_revision": self.speakers.revision if speaker_id else 0,
        })
        if reason:
            self.emit("source_committed", {
                **payload, "commit_id": payload["segment_id"], "boundary_reason": reason,
                "cutoff_sample": span["end_sample"],
            })
