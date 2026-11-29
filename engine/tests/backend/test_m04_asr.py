from time import monotonic, sleep
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID
import wave

import numpy as np
import pytest
from fastapi.testclient import TestClient

from nola_translator_engine.backend.app import create_app
from nola_translator_engine.audio.resample import StreamingAudioNormalizer
from nola_translator_engine.backend.asr_pipeline import AsrPipeline, SileroVadSegmenter
from nola_translator_engine.backend.contracts import SessionConfig
from nola_translator_engine.backend.gateway.bootstrap import BUNDLED_ASR_ID, build_default_gateway
from nola_translator_engine.backend.gateway.operations import AsrObservation

from realtime_fixtures import TOKEN, auth, cascade_config, frame, sensevoice_model_root
from test_m05_translation import FakeGateway


@pytest.mark.parametrize(("output", "pause"), [("asr", False), ("mt", False), ("tts", False), ("tts", True), ("mimo", False)])
def test_production_asr_pipeline_commits_accepted_pcm_on_eof_or_pause(monkeypatch, tmp_path, output, pause):
    from contextlib import ExitStack
    import json

    from nola_translator_engine.backend.contracts import AUDIO_KIND_OUTPUT, parse_audio_frame
    from nola_translator_engine.backend.gateway.adapters import MIMO_TTS_MODEL
    from nola_translator_engine.backend.gateway.operations import SynthesisChunk, SynthesisResult

    class Gateway:
        def __init__(self):
            self.mt = FakeGateway()

        def match(self, request):
            return self.mt.match(request)

        async def translate(self, *args, **kwargs):
            return await self.mt.translate(*args, **kwargs)

        async def synthesize(self, ctx, *, synthesis, request):
            text = synthesis.text
            assert text == "zh:Recognized audio."
            assert ctx.provider_options == ({"api_key": "mimo-test-key", "endpoint": "", "model": ""}
                                            if output == "mimo" else {})
            return SynthesisResult([SynthesisChunk(b"\x00\x01" * 240, 24000, terminal=True)])

        async def acquire(self, request):
            assert request.model_id == "resource:test-asr"
            return None, None, None, None

        async def release(self, instance, lease):
            pass

        async def transcribe(self, ctx, *, audio, language, request):
            assert audio and np.frombuffer(audio, dtype="<i2").max() > 0
            return AsrObservation("Recognized audio.", language="en", is_final=True)

        async def shutdown(self):
            pass

    monkeypatch.setattr(SileroVadSegmenter, "load", lambda self: None)
    monkeypatch.setattr(SileroVadSegmenter, "_speech_probability", lambda self, samples: 0.9)
    gateway = Gateway()
    app = create_app(control_token=TOKEN, gateway=gateway, enable_gateway=True)
    with TestClient(app) as client:
        config = cascade_config(input={"kind": "microphone"})
        recording = tmp_path / "audio.mp3"
        config["recording_path"] = str(recording)
        if output != "asr":
            config["pipeline"]["translation_model"] = "model:pinned-mt"
            config["required_outputs"].append("translated_text")
        if output in ("tts", "mimo"):
            config["pipeline"]["tts_model"] = MIMO_TTS_MODEL if output == "mimo" else "model:pinned-tts"
            config["required_outputs"].append("audio")
            config["speech_target_language"] = "zh"
        response = client.post("/api/v2/sessions", headers=auth(), json={
            "command_id": "create-asr", "owner": "quick_interpret",
            "config": config,
        })
        sid = response.json()["session_id"]
        route = f"/api/v2/sessions/{sid}"
        headers = {**auth(), "x-nola-tts-key": "mimo-test-key"} if output == "mimo" else auth()
        ack = client.post(route + "/commands", headers=headers, json={"command_id": "s", "type": "start"})
        assert ack.json()["result_state"] == "running"
        with ExitStack() as stack:
            audio = None
            if output in ("tts", "mimo"):
                audio = stack.enter_context(client.websocket_connect(route + "/audio", headers=auth()))
                audio.send_json({"frame": "hello", "consumer_id": "playback"})
                assert audio.receive_json()["playback_owner_id"] == "playback"
            ws = stack.enter_context(client.websocket_connect(route + "/input", headers=auth()))
            ws.send_json({
                "frame": "stream_open", "stream_handle": 3, "epoch": 0,
                "encoding": "pcm_s16le", "sample_rate": 16000, "channels": 1,
            })
            assert ws.receive_json()["frame"] == "stream_opened"
            ws.send_bytes(frame(3, 0, 0, 0, b"\x00\x01" * 320))
            assert ws.receive_json()["frame"] == "audio_accepted"
            if pause:
                paused = client.post(route + "/commands", headers=auth(), json={"command_id": "p", "type": "pause"})
                assert paused.json()["result_state"] == "paused"
                events = app.state.backend.session_manager.get(UUID(sid))._log.replay_from(0)
                assert {"source_committed", "translation_committed"} <= {event.event_type for event in events}
                resumed = client.post(route + "/commands", headers=auth(), json={"command_id": "r", "type": "resume"})
                assert resumed.json()["result_state"] == "running"
            else:
                ws.send_json({"frame": "stream_close", "stream_handle": 3, "eof": True})
            if audio is not None:
                claim = None
                while True:
                    message = audio.receive()
                    if "bytes" in message:
                        header, pcm = parse_audio_frame(message["bytes"], bytes_per_sample=2, channels=1)
                        assert header.kind == AUDIO_KIND_OUTPUT and len(pcm) == 480
                        break
                    event = json.loads(message["text"])
                    if event.get("event_type") == "playback_state" and event["payload"]["state"] == "claimed":
                        claim = event["payload"]
                assert claim is not None
                for state, offset in (("started", 0), ("finished", 240)):
                    audio.send_json({
                        "frame": "playback_ack", "owner_id": "playback", "claim_id": claim["claim_id"],
                        "playback_generation": claim["playback_generation"], "audio_stream_id": claim["audio_stream_id"],
                        "state": state, "played_sample_offset": offset,
                    })
            if pause:
                stopped = client.post(route + "/commands", headers=auth(), json={"command_id": "x", "type": "stop"})
                assert stopped.json()["result_state"] == "closed"
            deadline = monotonic() + 2
            while client.get(route, headers=auth()).json()["state"] != "closed":
                assert monotonic() < deadline
                sleep(0.01)
        events = app.state.backend.session_manager.get(UUID(sid))._log.replay_from(0)
        commit = next(event for event in events if event.event_type == "source_committed")
        assert commit.payload["text"] == "Recognized audio."
        assert commit.payload["cutoff_sample"] == 320
        assert recording.stat().st_size > 0
        if output != "asr":
            target = next(event for event in events if event.event_type == "translation_committed")
            assert target.payload["text"] == "zh:Recognized audio."
            assert target.payload["segment_id"] == commit.payload["segment_id"]


@pytest.mark.skipif(sensevoice_model_root() is None, reason="SenseVoice weights are unavailable")
async def test_real_silero_and_sensevoice_commit_bundled_speech():
    source = Path(__file__).resolve().parents[3] / "src/renderer/features/workbench/assets/speech-preview.wav"
    with wave.open(str(source), "rb") as wav:
        normalizer = StreamingAudioNormalizer(wav.getframerate(), wav.getnchannels())
        frames = normalizer.accept_int16(wav.readframes(wav.getnframes()), 0) + normalizer.finish()
    config = SessionConfig.model_validate(cascade_config(
        pipeline={"kind": "cascade", "asr_model": BUNDLED_ASR_ID},
    ))
    session = SimpleNamespace(
        session_id=UUID(int=1), pipeline_id="real-asr", epoch=0,
        config=config, source_revision_watermark=0,
    )
    events = []
    gateway = build_default_gateway(model_dir=sensevoice_model_root())
    try:
        pipeline = AsrPipeline(session, gateway, lambda kind, payload: events.append((kind, payload)))
        await pipeline.prepare()
        for audio in frames:
            await pipeline.accept(audio, round(audio.started_at_ms * 16))
        await pipeline.finish()
        assert any(kind == "source_committed" and payload["text"] for kind, payload in events)
    finally:
        await gateway.shutdown()
