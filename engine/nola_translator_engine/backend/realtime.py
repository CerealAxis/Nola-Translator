"""Owns realtime tasks for the production backend."""

import asyncio
from contextlib import AsyncExitStack, suppress
from pathlib import Path
from time import monotonic
from uuid import uuid4

from ..audio.devices import AudioDeviceUnavailableError
from ..audio.recorder import Mp3Recorder
from ..debug_log import exception_fields, log_exception, write as write_debug
from .asr_pipeline import AsrPipeline, CloudAsrPipeline
from .contracts import ErrorPayload, SessionCommand
from .desktop_capture import start_desktop_capture
from .gateway.adapters import MIMO_TTS_MODEL
from .gateway.capabilities import CallContext, GatewayError, GatewayErrorCode, Operation
from .gateway.gateway import MatchRequest, ModelGateway
from .latency import LatencyCapture
from .glossary import RealtimeGlossary
from .playback_queue import PlaybackQueue
from .s2s_audio import S2SAudioOutput
from .s2s_pipeline import S2SPipeline
from .s2s_provider import S2SProtocolError
from .translation_pipeline import TranslationScheduler
from .tts_pipeline import TtsPipeline


def _exception_location(error):
    trace = error.__traceback__
    if trace is None:
        return None
    while trace.tb_next is not None:
        trace = trace.tb_next
    frame = trace.tb_frame
    return f"{frame.f_globals.get('__name__', '')}.{frame.f_code.co_name}:{trace.tb_lineno}"


def _safe_error_details(error):
    details = {"exception": type(error).__name__}
    location = _exception_location(error)
    if location:
        details["origin"] = location
    cause = error.__cause__
    if cause is not None:
        details["cause_exception"] = type(cause).__name__
        location = _exception_location(cause)
        if location:
            details["cause_origin"] = location
    for candidate in (error, cause):
        if isinstance(candidate, OSError):
            for name in ("errno", "winerror"):
                value = getattr(candidate, name, None)
                if type(value) is int:
                    details.setdefault(name, value)
            native_code = next((value for value in candidate.args if type(value) is int), None)
            if native_code is not None:
                details.setdefault("native_code", native_code)
    return details


class RealtimePipelines:
    def __init__(self, gateway, ingestion, *, playback_db=":memory:"):
        self.gateway = gateway
        self.ingestion = ingestion
        self.active = {}
        self.captures = {}
        self.provider_connections = {}
        self.playbacks = {}
        self.playback_db = playback_db
        self.reconnected = set()
        self.recorders = {}
        self.translation_contexts = {}
        self.desktop_glossary = RealtimeGlossary()
        self.desktop_translators = set()

    async def update_glossary(self, snapshot):
        if self.desktop_glossary.update(snapshot):
            for translator in tuple(self.desktop_translators):
                await translator.refresh_glossary()

    @staticmethod
    def _latency_enabled(session):
        return session.owner == "quick_interpret" and session.config.latency_detection

    async def _start_capture(self, session, latency_detection):
        if session.owner == "meeting":
            return None
        observe = None
        if latency_detection:
            recorder = self.recorders.get(session.session_id)
            offset = recorder.samples_written if recorder is not None else None

            def emit(kind, payload):
                if offset is not None:
                    payload["recording_offset_sample"] = offset
                playback = self.playbacks.get(session.session_id)
                if isinstance(playback, S2SAudioOutput):
                    payload["audio_ms"] = playback.queued_ms
                session._log.submit(kind, payload)
            observe = LatencyCapture(emit).observe
        started = monotonic()
        try:
            return await start_desktop_capture(
                session.config.input, self.ingestion(session), session.epoch, observe=observe,
            )
        finally:
            write_debug("backend", "realtime.start.capture", {
                "sessionId": str(session.session_id), "backend": session.config.input.capture_backend,
                "elapsedMs": round((monotonic() - started) * 1000),
            })

    def _prepare_recording(self, session):
        path = session.config.recording_path
        if session.config.save_record and path and session.session_id not in self.recorders:
            target = Path(path)
            if not target.is_absolute() or target.name != "audio.mp3":
                raise ValueError("Invalid meeting audio destination")
            self.recorders[session.session_id] = Mp3Recorder(target, 16000, 1, exclusive=True)

    async def _close_recording(self, session_id):
        recorder = self.recorders.pop(session_id, None)
        if recorder is not None:
            await asyncio.to_thread(recorder.close)

    def effect(self, session, command):
        return asyncio.create_task(self._pause(session) if command.type == "pause" else self._command(session, command.type))

    async def _pause(self, session):
        key = session.session_id
        try:
            return await self._command(session, "pause")
        except Exception as error:
            self._report(session, error, stage="session")
            try:
                async with AsyncExitStack() as cleanup:
                    cleanup.callback(self.ingestion(session).reset)
                    cleanup.push_async_callback(self._close_recording, key)
                    playback = self.playbacks.pop(key, None)
                    if playback is not None:
                        cleanup.push_async_callback(playback.close)
                    capture = self.captures.pop(key, None)
                    if capture is not None:
                        cleanup.push_async_callback(capture.stop)
                    await self._stop(key)
            except Exception as cleanup_error:
                log_exception("backend", "realtime.pause.cleanup.failed", cleanup_error, sessionId=str(key))
            self.provider_connections.pop(key, None)
            self.reconnected.discard(key)
            self.translation_contexts.pop(key, None)
            session._log.submit("error", {"error": session.last_error.model_dump(mode="json")})
            return "failed"

    async def _command(self, session, command):
        key = session.session_id
        if command in ("stop", "pause", "reset_stream", "switch_pipeline"):
            playback = self.playbacks.get(key)
            retain_playback = command == "pause" and isinstance(playback, TtsPipeline)
            if playback is not None:
                generation = playback.pause() if retain_playback else playback.stop()
                session.playback_generation = max(session.playback_generation, generation)
                session._log.submit("playback_state", {
                    "state": "interrupted" if command == "pause" else "cancelled",
                    "playback_generation": session.playback_generation,
                })
            if command == "pause" or (command == "stop" and session.owner == "quick_interpret"
                                      and key in self.captures and key in self.active):
                task = self.active.get(key)
                capture = self.captures.get(key)
                if capture is not None:
                    await capture.stop()
                self.ingestion(session).seal_input()
                if task is not None:
                    _, pending = await asyncio.wait({task}, timeout=15 if command == "stop" else 8)
                    if pending:
                        write_debug("backend", "realtime.drain.timeout", {"sessionId": str(key), "command": command})
                        task.cancel()
                        result, = await asyncio.gather(task, return_exceptions=True)
                        if isinstance(result, Exception):
                            raise result
                    else:
                        if task.cancelled():
                            raise RuntimeError("Realtime pipeline was cancelled before draining")
                        await task
                if command == "stop":
                    self.translation_contexts.pop(key, None)
            else:
                await self._stop(key)
                self.translation_contexts.pop(key, None)
            if playback is not None and not retain_playback:
                self.playbacks.pop(key, None)
                await playback.close()
            self.ingestion(session).reset()
        if command == "stop":
            await self._close_recording(key)
            self.provider_connections.pop(key, None)
            self.reconnected.discard(key)
            return "closed"
        if command == "pause":
            return "failed" if session.state == "failed" else "paused"
        if command in ("reset_stream", "switch_pipeline") and session.state == "paused":
            return "paused"
        if command in ("start", "resume", "reset_stream", "switch_pipeline"):
            config = session.config.pipeline
            if config.kind == "s2s":
                return await self._start_s2s(session)
            pending_source = []
            latency_detection = self._latency_enabled(session)
            unavailable = set()

            def recovered(stage, target=""):
                unavailable.discard((stage, target))
                last = session.last_error
                if last and last.scope == "task" and last.stage == stage and last.safe_details.get("target_language", "") == target:
                    session.last_error = None

            def task_error(error):
                details = error.setdefault("safe_details", {})
                group = (error["stage"], details.get("target_language", ""))
                if details.pop("unavailable", False):
                    first = not any(stage == group[0] for stage, _ in unavailable)
                    unavailable.add(group)
                    if first:
                        details["unavailable"] = True
                        if session.owner == "meeting":
                            session.last_error = ErrorPayload.model_validate(error)
                session._log.submit("error", {"error": error})

            def emit(event, payload):
                if event == "error" and payload["error"]["scope"] == "task":
                    task_error(payload["error"])
                    return
                session._log.submit(event, payload)
                if config.translation_model and event in ("source_text", "source_committed"):
                    pending_source.append((event, payload))

            pipeline = None
            provider_context = None
            mt = None
            playback = self.playbacks.get(key)
            speech_language = session.config.speech_target_language

            def emit_translation(event, payload):
                if event == "error" and payload["error"]["scope"] == "task":
                    task_error(payload["error"])
                    return
                if event == "translation_committed":
                    recovered("mt", payload["target_language"])
                session._log.submit(event, payload)
                if playback is not None and event == "translation_committed" and payload["target_language"] == (playback.language or speech_language):
                    playback.translation_committed(payload)

            def emit_playback(event, payload):
                session._log.submit(event, payload)
                if event == "synthesis_state" and payload.get("failure"):
                    task_error(payload["failure"])
                elif event == "synthesis_state" and payload["state"] == "complete":
                    recovered("tts")

            connection = self.provider_connections.get(key, {})
            stage = "mt"
            try:
                if config.translation_model:
                    mt = TranslationScheduler(
                        self.gateway, session_id=str(key), pipeline_id=str(session.pipeline_id),
                        epoch=session.epoch, model_id=config.translation_model,
                        target_languages=session.config.target_languages, event_sink=emit_translation,
                        preview_interval_ms=session.config.translation_preview_interval_ms,
                        provider_options=connection.get("mt_options"),
                        fallback_model_id=config.fallback_translation_model,
                        fallback_provider_options=connection.get("fallback_mt_options"),
                        latency_detection=latency_detection,
                        glossary=self.desktop_glossary if session.owner in ("quick_interpret", "meeting") else None,
                        text_processing_scene={
                            "quick_interpret": "quick-interpret",
                            "meeting": "game:voice" if session.meeting_surface == "game" else "meeting",
                        }.get(session.owner),
                    )
                stage = "asr"
                started = monotonic()
                if config.asr_model in ("aliyun", "minimax", "deepseek"):
                    request = MatchRequest(Operation.TRANSCRIBE, model_id=config.asr_model, source_language=session.config.source_language)
                    observations = []
                    context = self.gateway.cloud_asr_session(request, connection.get("asr_options", {}), observe=observations.append)
                    provider_config = await context.__aenter__()
                    provider_context = context
                    provider_config = provider_config.model_copy(update={
                        "max_segment_ms": session.config.max_segment_ms, "silence_end_ms": session.config.silence_end_ms,
                    })
                    pipeline = CloudAsrPipeline(session, provider_config, emit, latency_detection=latency_detection,
                                                observe=observations[0] if observations else None)
                else:
                    pipeline = AsrPipeline(session, self.gateway, emit, latency_detection=latency_detection)
                await pipeline.prepare()
                write_debug("backend", "realtime.start.asr", {"sessionId": str(key), "elapsedMs": round((monotonic() - started) * 1000)})
                if config.translation_model and isinstance(self.gateway, ModelGateway):
                    stage = "mt"
                    started = monotonic()
                    for target in session.config.target_languages:
                        request = MatchRequest(Operation.TRANSLATE, model_id=config.translation_model, target_language=target)
                        if not self.gateway.match(request).entry.configuration.is_cloud:
                            instance, lease, _, _ = await self.gateway.acquire(request)
                            await self.gateway.release(instance, lease)
                    write_debug("backend", "realtime.start.mt", {"sessionId": str(key), "elapsedMs": round((monotonic() - started) * 1000)})
                stage = "recording"
                self._prepare_recording(session)
                if config.tts_model and playback is None:
                    stage = "tts"
                    if not config.translation_model or speech_language not in session.config.target_languages:
                        raise ValueError("Speech output requires a matching translation target")
                    self.gateway.match(MatchRequest(
                        Operation.SYNTHESIZE, model_id=config.tts_model,
                        target_language=speech_language, required_outputs=["speech"],
                    ))
                    tts_options = connection.get("tts_options", {})
                    if config.tts_model.startswith(MIMO_TTS_MODEL) and not tts_options.get("api_key"):
                        raise ValueError("Speech provider credential is missing")
                    playback = TtsPipeline(
                        self.gateway, PlaybackQueue(
                            self.playback_db if session.config.save_record else ":memory:",
                            f"{session.pipeline_id}:{session.epoch}",
                            initial_generation=session.playback_generation,
                        ),
                        pipeline_id=str(session.pipeline_id), epoch=session.epoch,
                        model_id=config.tts_model, voice=config.tts_voice, snapshot=config.tts_snapshot, event_sink=emit_playback,
                        provider_options=tts_options,
                        live=True,
                        latency_detection=latency_detection,
                    )
                    self.playbacks[key] = playback
                stage = "capture"
                capture = await self._start_capture(session, latency_detection)
            except (Exception, asyncio.CancelledError) as error:
                try:
                    async with AsyncExitStack() as cleanup:
                        if playback is not None:
                            self.playbacks.pop(key, None)
                            cleanup.push_async_callback(playback.close)
                        cleanup.push_async_callback(self._close_recording, key)
                        if mt is not None:
                            cleanup.push_async_callback(mt.close)
                        if provider_context is not None:
                            cleanup.push_async_exit(provider_context)
                        if pipeline is not None:
                            cleanup.push_async_callback(pipeline.close)
                except Exception as cleanup_error:
                    write_debug("backend", "realtime.cleanup.failed", {
                        "sessionId": str(key), "stage": stage, **exception_fields(cleanup_error),
                    })
                if isinstance(error, asyncio.CancelledError):
                    raise
                self._report(session, error, stage=stage, preparing=True)
                session._log.submit("error", {"error": session.last_error.model_dump(mode="json")})
                return "failed"
            if capture is not None:
                self.captures[key] = capture
            if playback is not None and command == "resume":
                playback.epoch = session.epoch
                playback.event_sink = emit_playback
                playback.resume()
            if mt is not None and mt.glossary is not None:
                self.desktop_translators.add(mt)
            self.active[key] = asyncio.create_task(self._run(session, pipeline, capture, mt, pending_source, provider_context))
            return "running"
        return session.state

    async def _start_s2s(self, session):
        config = session.config
        key = session.session_id
        latency_detection = self._latency_enabled(session)
        connection = self.provider_connections.get(key)
        outputs = set(config.required_outputs)
        from .live_translation import PROVIDERS
        expected = PROVIDERS.get(config.pipeline.s2s_model, "aliyun")
        if not connection or connection.get("provider") != expected or len(config.target_languages) != 1:
            session.last_error = ErrorPayload(
                code="INVALID_CONFIG", stage="pipeline", message_key="pipeline.s2sConfigurationUnavailable",
            )
            session._log.submit("error", {"error": session.last_error.model_dump(mode="json")})
            return "failed"
        model = config.pipeline.s2s_model
        target = config.target_languages[0]
        if "audio" in outputs and target != config.speech_target_language:
            session.last_error = ErrorPayload(
                code="INVALID_CONFIG", stage="pipeline", message_key="pipeline.s2sSpeechLanguageMismatch",
            )
            session._log.submit("error", {"error": session.last_error.model_dump(mode="json")})
            return "failed"
        required = ["source_text"] if "source_text" in outputs else []
        provider_outputs = ["target", "source"] if "source_text" in outputs else ["target"]
        if "audio" in outputs:
            required.append("speech")
            provider_outputs.append("audio")
        request = MatchRequest(
            operation=Operation.S2S_SESSION, model_id=model, source_language=config.source_language,
            target_language=target, required_outputs=required,
        )
        ctx = CallContext(Operation.S2S_SESSION, str(key), session_id=key,
                          pipeline_id=str(session.pipeline_id), epoch=session.epoch)
        provider_context = self.gateway.s2s_session(ctx, request=request, config={
            **connection, "source_language": config.source_language, "target_language": target,
            "outputs": provider_outputs,
        })
        stage = "s2s"
        try:
            provider = await provider_context.__aenter__()
            try:
                stage = "recording"
                self._prepare_recording(session)
                stage = "capture"
                capture = await self._start_capture(session, latency_detection)
            except (Exception, asyncio.CancelledError):
                try:
                    await provider_context.__aexit__(None, None, None)
                except Exception as cleanup_error:
                    write_debug("backend", "realtime.cleanup.failed", {
                        "sessionId": str(key), "stage": stage, **exception_fields(cleanup_error),
                    })
                raise
        except (Exception, asyncio.CancelledError) as error:
            try:
                await self._close_recording(key)
            except Exception as cleanup_error:
                write_debug("backend", "realtime.cleanup.failed", {
                    "sessionId": str(key), "stage": stage, **exception_fields(cleanup_error),
                })
            if isinstance(error, asyncio.CancelledError):
                raise
            self._report(session, error, stage=stage, preparing=True)
            session._log.submit("error", {"error": session.last_error.model_dump(mode="json")})
            return "failed"
        playback = S2SAudioOutput(
            session, event_sink=session._log.submit, latency_detection=latency_detection,
        ) if "audio" in outputs else None
        if playback is not None:
            self.playbacks[key] = playback

        pipeline = S2SPipeline(
            session, provider, session._log.submit,
            on_audio=(playback.enqueue if session.owner == "quick_interpret" else playback.accept) if playback else None,
            latency_detection=latency_detection,
        )
        if capture is not None:
            self.captures[key] = capture
        self.active[key] = asyncio.create_task(self._run(session, pipeline, capture, None, [], provider_context))
        return "running"

    async def _run(self, session, pipeline, capture, mt, pending_source, provider_context=None):
        reconnect = False
        try:
            while session.state in ("preparing", "recovering"):
                await asyncio.sleep(0)
            if capture is None:
                await self._consume(session, pipeline, mt, pending_source)
            else:
                async with asyncio.TaskGroup() as tasks:
                    tasks.create_task(capture.pump())
                    tasks.create_task(self._consume(session, pipeline, mt, pending_source))
        except Exception as error:
            playback = self.playbacks.get(session.session_id)
            if playback is not None:
                session.playback_generation = playback.stop()
                session._log.submit("playback_state", {
                    "state": "cancelled", "playback_generation": session.playback_generation,
                })
            self._report(session, error)
            reconnect = (
                session.owner != "meeting" and provider_context is not None and session.state == "running"
                and session.last_error.code == "PROVIDER_DISCONNECTED"
                and session.session_id not in self.reconnected
            )
            if reconnect:
                self.reconnected.add(session.session_id)
                self.manager.recover_session(session.session_id, session.last_error)
            else:
                self.manager.fail_session(session.session_id, session.last_error)
        finally:
            try:
                async with AsyncExitStack() as cleanup:
                    if capture is not None:
                        cleanup.callback(self.captures.pop, session.session_id, None)
                        cleanup.push_async_callback(capture.stop)
                    if mt is not None:
                        cleanup.callback(self.desktop_translators.discard, mt)
                        cleanup.push_async_callback(mt.close)
                    if provider_context is not None:
                        cleanup.push_async_callback(provider_context.__aexit__, None, None, None)
                    await pipeline.close()
            finally:
                if self.active.get(session.session_id) is asyncio.current_task():
                    self.active.pop(session.session_id)
                if reconnect or session.state in ("closed", "failed"):
                    playback = self.playbacks.pop(session.session_id, None)
                    try:
                        if not reconnect:
                            self.provider_connections.pop(session.session_id, None)
                            self.reconnected.discard(session.session_id)
                            self.translation_contexts.pop(session.session_id, None)
                            await self._close_recording(session.session_id)
                    finally:
                        if playback is not None:
                            await playback.close()
        if reconnect and session.state == "recovering":
            ack = await self.manager.command(session.session_id, SessionCommand(
                command_id=str(uuid4()), type="reset_stream",
            ))
            if ack.result_state == "failed":
                self.provider_connections.pop(session.session_id, None)
                self.reconnected.discard(session.session_id)

    async def _consume(self, session, pipeline, mt, pending_source):
        ingestion = self.ingestion(session)
        context = self.translation_contexts.setdefault(session.session_id, []) if mt is not None else []

        async def dispatch_source():
            batch = pending_source[:]
            pending_source.clear()
            for event, payload in batch:
                if event == "source_committed":
                    await mt.source_final(payload, {"history": list(context)})
                    if payload["text"]:
                        context.append(payload["text"])
                        del context[:-3]
                elif session.config.translation_preview and payload["text_state"] != "committed":
                    await mt.source_snapshot(payload, {"history": list(context)})

        while True:
            if isinstance(pipeline, (AsrPipeline, CloudAsrPipeline)):
                pipeline.check()
            elif isinstance(pipeline, S2SPipeline) and pipeline.receiver.done():
                await pipeline.receiver
                raise S2SProtocolError("provider_finished_unexpectedly")
            if mt is not None and pending_source:
                await dispatch_source()
            frames = ingestion.consume_frames(1)
            if frames:
                for frame, start in frames:
                    recorder = self.recorders.get(session.session_id)
                    if recorder is not None:
                        write = asyncio.create_task(asyncio.to_thread(
                            recorder.write_capture, frame.samples.astype("<f4", copy=False).tobytes(), "float32"))
                        try:
                            await asyncio.shield(write)
                        except asyncio.CancelledError:
                            await write
                            raise
                    if isinstance(pipeline, AsrPipeline):
                        await pipeline.accept(frame, start, allow_preview=ingestion.buffered_ms < ingestion.buffer_warn_ms)
                    else:
                        await pipeline.accept(frame, start)
                await asyncio.sleep(0)
            elif ingestion.input_finished:
                pausing = session.state in ("pausing", "stopping")
                await pipeline.finish()
                if not pausing:
                    self.manager.drain_session(session.session_id)
                if mt is not None:
                    await dispatch_source()
                    await mt.wait_idle()
                if pausing:
                    return
                playback = self.playbacks.get(session.session_id)
                if playback is not None:
                    await playback.wait_idle()
                await self._close_recording(session.session_id)
                self.manager.complete_drain(session.session_id)
                return
            else:
                await asyncio.sleep(0.02)

    @staticmethod
    def _report(session, error, *, stage="pipeline", preparing=False):
        from ..recognition.aliyun import CloudRecognitionError
        from .capture_process_loopback import ProcessLoopbackError
        from .process_sources import ProcessSourceError

        while isinstance(error, BaseExceptionGroup):
            error = error.exceptions[0]
        details = _safe_error_details(error)
        correlation_id = error.correlation_id if isinstance(error, GatewayError) else str(uuid4())
        log_exception("backend", "realtime.failed", error, sessionId=str(getattr(session, "session_id", "")),
                      stage=stage, correlationId=correlation_id)
        if isinstance(error, ProcessSourceError) or (isinstance(error, ProcessLoopbackError) and session.config.input.kind == "process_audio"):
            reason = error.reason if isinstance(error, ProcessSourceError) else error.stage
            session.last_error = ErrorPayload(
                code="AUDIO_SOURCE_UNAVAILABLE", stage="capture", message_key=f"audio.{reason}",
                safe_details={**details, "reason": reason}, correlation_id=correlation_id,
            )
            return
        if stage == "capture" and isinstance(error, AudioDeviceUnavailableError):
            session.last_error = ErrorPayload(
                code="AUDIO_SOURCE_UNAVAILABLE", stage=stage, message_key="audio.deviceUnavailable",
                safe_details=details, correlation_id=correlation_id,
            )
            return
        if stage == "capture" and isinstance(error, (OSError, ProcessLoopbackError)):
            session.last_error = ErrorPayload(
                code="AUDIO_SOURCE_UNAVAILABLE", stage=stage, message_key="audio.captureStartFailed",
                safe_details=details, correlation_id=correlation_id, retryable=True,
            )
            return
        if isinstance(error, S2SProtocolError):
            session.last_error = ErrorPayload(
                code="PROVIDER_DISCONNECTED", stage="s2s", message_key="pipeline.s2sConnectionLost",
                retryable=True, safe_details={**details, "provider_error": str(error)[:128]},
                correlation_id=correlation_id,
            )
            return
        if isinstance(error, CloudRecognitionError):
            retryable = error.reason in ("recognitionNetworkError", "recognitionTimeout")
            session.last_error = ErrorPayload(
                code="PROVIDER_DISCONNECTED" if retryable else "MODEL_NOT_READY",
                stage="asr", message_key=f"pipeline.{error.reason}", retryable=retryable,
                safe_details={**details, "provider_error": error.reason}, correlation_id=correlation_id,
            )
            return
        if isinstance(error, GatewayError) and error.stage == "speaker":
            session.last_error = ErrorPayload(
                code="MODEL_NOT_READY", stage="speaker", message_key="pipeline.speakerInstallationInvalid",
                safe_details=details, correlation_id=correlation_id,
            )
            return
        if (isinstance(error, GatewayError) and error.stage == "asr"
                and error.code == GatewayErrorCode.RESOURCE_EXHAUSTED and error.fatal_scope == "session"):
            session.last_error = ErrorPayload(
                code="RESOURCE_EXHAUSTED", stage="asr", scope="session", fatal=True,
                message_key="pipeline.finalRecognitionQueueFull", correlation_id=correlation_id,
                safe_details=details,
            )
            return
        if isinstance(error, GatewayError):
            code = {
                GatewayErrorCode.INVALID_INPUT: "INVALID_CONFIG",
                GatewayErrorCode.CAPABILITY_MISMATCH: "CAPABILITY_MISMATCH",
                GatewayErrorCode.MODEL_NOT_INSTALLED: "MODEL_NOT_READY",
                GatewayErrorCode.MODEL_INTEGRITY: "MODEL_NOT_READY",
                GatewayErrorCode.RESOURCE_EXHAUSTED: "RESOURCE_EXHAUSTED",
                GatewayErrorCode.LOAD_FAILED: "MODEL_NOT_READY",
                GatewayErrorCode.WORKER_EXITED: "MODEL_NOT_READY",
                GatewayErrorCode.WORKER_OOM: "RESOURCE_EXHAUSTED",
                GatewayErrorCode.LEASE_CONFLICT: "RESOURCE_BUSY",
                GatewayErrorCode.PROVIDER_ERROR: "INTERNAL_ERROR" if error.stage == "asr" and not isinstance(
                    error.__cause__, CloudRecognitionError) else "PROVIDER_DISCONNECTED",
                GatewayErrorCode.NOT_SUPPORTED: "CAPABILITY_MISMATCH",
            }.get(error.code, "INTERNAL_ERROR")
            session.last_error = ErrorPayload(
                code=code, stage=error.stage, message_key=f"pipeline.{error.__cause__.reason}"
                if error.stage == "asr" and isinstance(error.__cause__, CloudRecognitionError) else f"gateway.{error.code.value}",
                correlation_id=error.correlation_id, provider_code=error.provider_code,
                retryable=error.retryable, retry_after_ms=error.retry_after_ms,
                safe_details=details,
            )
            return
        session.last_error = ErrorPayload(
            code="INTERNAL_ERROR", stage=stage,
            message_key="pipeline.startFailed" if preparing else "pipeline.runtimeFailed",
            safe_details=details, correlation_id=correlation_id,
        )

    async def _stop(self, key):
        task = self.active.pop(key, None)
        if task is not None:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task

    async def shutdown(self):
        for key in list(self.active):
            await self._stop(key)
        for playback in self.playbacks.values():
            await playback.close()
        self.playbacks.clear()
        for key in list(self.recorders):
            await self._close_recording(key)
        self.provider_connections.clear()
        self.translation_contexts.clear()
