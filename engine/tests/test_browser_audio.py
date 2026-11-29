"""Browser PCM boundaries, timeline isolation, and responsive control with stalled inference."""

import asyncio
import base64
from unittest.mock import AsyncMock

import numpy as np
import pytest

from nola_translator_engine.protocol import (
    PushAudioCommand,
    ResetStreamCommand,
    SessionConfig,
    FinishStreamCommand,
    SetSessionPausedCommand,
    StartSessionCommand,
    parse_command_line,
    parse_event_line,
    serialize_event,
)
from nola_translator_engine.recognition.base import RecognitionUpdate
from nola_translator_engine.runtime import EngineRuntime


def config(**changes):
    return SessionConfig(**dict(dict(audioSource={"kind": "browserTab", "streamId": "tab-one"},
        browserTimeline={"epoch": 0, "videoTimeMs": 5000, "playbackRate": 1},
        recognitionMode="realtime", recognitionModelId="sensevoice-small",
        sourceLanguage="en", targetLanguages=[]), **changes))


def audio(session_id="session", **changes):
    return PushAudioCommand(**dict(dict(protocolVersion=1, type="pushAudio", requestId="pcm",
        sessionId=session_id, streamId="tab-one", epoch=0, sequence=0, sampleRate=16000,
        capturedAtMs=0, pcmBase64=base64.b64encode(bytes(640)).decode()), **changes))


def reset(session_id="session", epoch=0, video_time=5000, rate=1):
    return ResetStreamCommand(protocolVersion=1, type="resetStream", requestId="reset",
        sessionId=session_id, epoch=epoch, videoTimeMs=video_time, playbackRate=rate)


class FakeRecognizer:
    def __init__(self):
        self.on_update = None
        self.accept_started = asyncio.Event()
        self.flush_started = asyncio.Event()
        self.block_accept = False
        self.block_flush = False
        self.flush_release = asyncio.Event()
        self.flush_updates = []
        self.accepted_frames = 0
        self.closed = False

    async def accept(self, frame):
        self.accepted_frames += 1
        self.accept_started.set()
        if self.block_accept:
            await asyncio.Event().wait()
        return []

    async def flush(self, ended_at_ms):
        self.flush_started.set()
        if self.block_flush:
            await self.flush_release.wait()
        return self.flush_updates

    async def close(self):
        self.closed = True


async def started_runtime(tmp_path, monkeypatch, **changes):
    events = []
    runtime = EngineRuntime(tmp_path / "models", events.append)
    recognizer = FakeRecognizer()
    monkeypatch.setattr(runtime.resources, "is_installed", lambda _: True)
    monkeypatch.setattr(runtime, "_configure_device_plan", AsyncMock())
    monkeypatch.setattr(runtime, "_create_recognizer", AsyncMock(return_value=recognizer))
    monkeypatch.setattr(runtime, "_unload_session_models", AsyncMock())
    monkeypatch.setattr(runtime, "_fresh_recognizer", lambda: FakeRecognizer())
    monkeypatch.setattr(runtime.service.device_registry, "resolve", lambda *_: pytest.fail("WASAPI opened"))
    result = await runtime.handle(StartSessionCommand(protocolVersion=1, type="startSession",
        requestId="start", config=config(**changes)))
    assert result[0].type == "sessionStarted", result
    session_id = result[0].sessionId
    return runtime, events, session_id, recognizer


@pytest.mark.asyncio
async def test_seeks_keep_one_consumer_and_deliver_audio_to_the_new_recognizer(tmp_path, monkeypatch):
    runtime, _, session_id, _ = await started_runtime(tmp_path, monkeypatch)
    await runtime.handle(reset(session_id))
    try:
        for epoch in (1, 2):
            await runtime.handle(SetSessionPausedCommand(protocolVersion=1, type="setSessionPaused",
                requestId="pause", sessionId=session_id, paused=True))
            await runtime.handle(reset(session_id, epoch=epoch, video_time=epoch * 10000))
            await runtime.handle(SetSessionPausedCommand(protocolVersion=1, type="setSessionPaused",
                requestId="resume", sessionId=session_id, paused=False))
            await asyncio.sleep(0)
            consumers = [task for task in asyncio.all_tasks()
                         if task.get_coro().__qualname__ == "EngineRuntime._run_session"]
            assert consumers == [runtime.session_task]
            assert (await runtime.handle(audio(session_id, epoch=epoch)))[0].type == "audioAccepted"
            await asyncio.wait_for(runtime.recognizer.accept_started.wait(), 1)
            assert runtime.recognizer.accepted_frames == 1
    finally:
        await runtime.close()
        # Also clean up the orphan produced by the pre-fix implementation.
        consumers = [task for task in asyncio.all_tasks()
                     if task.get_coro().__qualname__ == "EngineRuntime._run_session"]
        for task in consumers:
            task.cancel()
        await asyncio.gather(*consumers, return_exceptions=True)


class ThreadLockedModel:
    """Use the same inference-lock ownership as native ASR without loading model weights."""

    def __init__(self):
        self.loaded = True
        self.lock = threading.Lock()
        self.started = threading.Event()
        self.release = threading.Event()
        self.unload_started = threading.Event()
        self.idle_started = threading.Event()

    def describe(self):
        return "loaded" if self.loaded else "unloaded"

    def transcribe(self, samples, *, prefix=None, language=None):
        with self.lock:
            self.started.set()
            self.release.wait(5)
            return "late native result", "en"

    def unload(self):
        self.unload_started.set()
        with self.lock:
            self.loaded = False

    def wait_idle(self):
        self.idle_started.set()
        with self.lock:
            pass


def finish_command(session_id, epoch=0):
    return FinishStreamCommand(protocolVersion=1, type="finishStream", requestId="finish",
        sessionId=session_id, epoch=epoch)


@pytest.mark.asyncio
async def test_finish_drains_accepted_pcm_and_emits_final_before_completion(tmp_path, monkeypatch):
    runtime, emitted, session_id, _ = await started_runtime(tmp_path, monkeypatch)
    await runtime.handle(reset(session_id))
    recognizer = runtime.recognizer
    recognizer.block_flush = True
    recognizer.flush_updates = [RecognitionUpdate("end-tail", 0, 0, 200, "last words", "en", True)]
    await runtime.handle(audio(session_id, pcmBase64=base64.b64encode(bytes(6400)).decode()))
    command = finish_command(session_id)
    assert parse_command_line(command.model_dump_json()) == command
    assert await asyncio.wait_for(runtime.handle(command), 0.3) == []
    await asyncio.wait_for(recognizer.flush_started.wait(), 1)
    assert recognizer.accepted_frames == 10
    assert not [event for event in emitted if event.type == "streamFinished"]
    assert (await runtime.handle(audio(session_id, sequence=1, capturedAtMs=200)))[0].code == "invalidConfiguration"
    recognizer.flush_release.set()
    await asyncio.wait_for(runtime._finish_stream_task, 1)
    assert [event.type for event in emitted[-2:]] == ["caption", "streamFinished"]
    assert emitted[-2].segment.isFinal and emitted[-2].segment.sourceText == "last words"
    assert emitted[-1].sessionId == session_id and emitted[-1].epoch == 0
    assert parse_event_line(serialize_event(emitted[-1])) == emitted[-1]
    await runtime.close()
    assert len([event for event in emitted if event.type == "caption"]) == 1
