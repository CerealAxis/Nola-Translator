import asyncio
from contextlib import asynccontextmanager
from threading import Event
from time import monotonic, sleep
from types import SimpleNamespace
from uuid import uuid4

import numpy as np
import pytest
from fastapi.testclient import TestClient

from nola_translator_engine.audio.devices import AudioDeviceRegistry, _stable_device_id
from nola_translator_engine.audio.resample import AudioFrame
from nola_translator_engine.backend import api, meeting, meeting_audio
from nola_translator_engine.backend.app import create_app
from nola_translator_engine.backend.gateway.operations import AsrObservation, SynthesisChunk, SynthesisResult
from nola_translator_engine.backend.s2s_provider import MODELS, S2SObservation, S2SProtocolError
from nola_translator_engine.recognition.volume_gate import SileroVadSegmenter
from test_m05_translation import FakeGateway
from test_m07_s2s_pipeline import Provider


AUTH = {"authorization": "Bearer test", "x-nola-provider-key": "test", "x-nola-provider-workspace": "test"}
OUTPUT_NAMES = ("CABLE-A Input (VB-Audio)", "Headphones")
INPUT_NAMES = ("Microphone", "fixture")


def config(kind="s2s"):
    pipeline = ({"kind": "s2s", "s2s_model": MODELS[0]} if kind == "s2s" else {
        "kind": "cascade", "asr_model": "resource:test-asr", "translation_model": "model:pinned-mt",
        "tts_model": "voice",
    })
    body = {"command_id": str(uuid4()), "passthrough_key": "F8"}
    for i, lane in enumerate(("uplink", "downlink")):
        target = ("en", "zh")[i]
        body[lane] = {
            "pipeline": pipeline, "input": (
                {"kind": "microphone", "device_id": INPUT_NAMES[0]} if i == 0 else
                {"kind": "process_audio", "capture_backend": "windows_process_include", "process_selection_id": INPUT_NAMES[1]}
            ),
            "source_language": "auto" if kind == "s2s" else ("zh", "en")[i],
            "target_languages": [target], "speech_target_language": target,
            "required_outputs": ["audio"], "silence_end_ms": 300,
        }
        body[f"{lane}_output_id"] = _stable_device_id("systemOutput", OUTPUT_NAMES[i])
    return body


class Stream:
    def __init__(self, callback):
        self.callback = callback
        self.closed = False

    def is_active(self):
        return not self.closed

    def close(self):
        self.closed = True

    def render(self, frames=320):
        pcm, _ = self.callback(None, frames, {"current_time": 0, "output_buffer_dac_time": 0}, 0)
        return np.frombuffer(pcm, dtype=np.float32)


class AudioBackend:
    def get_host_api_info_by_type(self, _kind):
        return {"index": 0, "deviceCount": len(OUTPUT_NAMES)}

    def get_device_info_by_host_api_device_index(self, _host, index):
        return {"index": index, "name": OUTPUT_NAMES[index], "maxOutputChannels": 1, "defaultSampleRate": 16000}

    def open(self, *, stream_callback, **_options):
        return Stream(stream_callback)

    def terminate(self):
        pass


class Capture:
    def __init__(self):
        self.pending = asyncio.Queue()
        self.closed = False

    async def start(self):
        pass

    def stop(self):
        self.closed = True

    def put(self, value):
        self.pending.put_nowait(AudioFrame(np.full(320, value, np.float32), monotonic() * 1000))

    async def frames(self):
        while not self.closed:
            yield await self.pending.get()


class Gateway:
    def __init__(self, block=False, fail=False):
        self.providers = []
        self.second = Event()
        self.block, self.fail = block, fail
        self.active = 0

    @asynccontextmanager
    async def s2s_session(self, ctx, *, request, config):
        assert config["api_key"] == "test"
        provider = Provider([])
        self.providers.append(provider)
        self.active += 1
        try:
            if self.active == 2:
                self.second.set()
                if self.block:
                    await asyncio.Event().wait()
                if self.fail:
                    raise S2SProtocolError("fixture")
            yield provider
        finally:
            await provider.close()
            self.active -= 1

    async def shutdown(self):
        pass


@pytest.fixture
def audio(monkeypatch):
    outputs = dict(zip((config()["uplink_output_id"], config()["downlink_output_id"]), OUTPUT_NAMES))
    monkeypatch.setattr(AudioDeviceRegistry, "refresh", lambda _: [
        *(SimpleNamespace(device_id=id_, name=name, kind="systemOutput") for id_, name in outputs.items()),
        SimpleNamespace(device_id="16ch", name="CABLE In 16ch (VB-Audio Virtual Cable)", kind="systemOutput"),
        SimpleNamespace(device_id=INPUT_NAMES[0], name=INPUT_NAMES[0], kind="microphone"),
        SimpleNamespace(device_id="cable-a-mic", name="CABLE-A Output (VB-Audio)", kind="microphone"),
    ])
    captures = dict(zip(INPUT_NAMES, (Capture(), Capture())))
    monkeypatch.setattr(meeting, "_desktop_backend", lambda config: captures[config.process_selection_id or config.device_id])
    monkeypatch.setattr(meeting_audio.pyaudio, "PyAudio", AudioBackend)
    key = Event()
    monkeypatch.setattr(api, "_key_reader", lambda _: key.is_set)
    return captures, key


def wait_until(predicate):
    deadline = monotonic() + 5
    while not predicate():
        assert monotonic() < deadline
        sleep(0.01)


def test_meeting_two_provider_routes_hold_fence_restore_and_release(audio):
    captures, key = audio
    gateway = Gateway()
    app = create_app(control_token="test", gateway=gateway, enable_gateway=True)
    with TestClient(app) as client:
        body = config()
        response = client.post("/api/v2/meetings", json=body, headers=AUTH)
        assert response.status_code == 201, response.text
        state = response.json()
        url = f"/api/v2/meetings/{body['command_id']}"
        assert state["meeting_id"] == body["command_id"] and gateway.active == 2
        assert state["uplink"]["session_id"] != state["downlink"]["session_id"]
        assert client.post("/api/v2/meetings", json=body, headers=AUTH).json() == state
        assert client.post("/api/v2/sessions", json={
            "command_id": "quick", "owner": "quick_interpret", "config": body["uplink"],
        }, headers=AUTH).json()["error"]["safe_details"]["current_owner"] == "meeting"
        group = app.state.backend.meetings[next(iter(app.state.backend.meetings))]
        up, down = group.routes

        def audio_packet(route):
            playback = group.ctx.pipeline_registry.playbacks[route.session.session_id]
            return playback.accept(
                S2SObservation("audio", "target", "reply", pcm=b"\x00\x40" * 320, sample_rate=16000),
                "translation", None,
            )

        for route in (up, down):
            client.portal.call(audio_packet, route)
        assert up.output.translation_samples == down.output.translation_samples == 320

        key.set()
        wait_until(lambda: client.get(url, headers=AUTH).json()["passthrough_active"])
        assert up.output.translation_samples == 0 and down.output.translation_samples == 320
        client.portal.call(audio_packet, up)
        assert up.output.translation_samples == 0
        client.portal.call(captures[INPUT_NAMES[0]].put, 0.25)
        client.portal.call(captures[INPUT_NAMES[1]].put, 0.125)
        wait_until(lambda: bool(up.output.original) and bool(gateway.providers[1].input))
        telemetry = client.get(url, headers=AUTH).json()["telemetry"]
        assert telemetry["uplink"]["input_peak"] == pytest.approx(0.25)
        assert telemetry["downlink"]["input_peak"] == pytest.approx(0.125)
        assert telemetry["uplink"]["input_age_ms"] is not None
        assert np.allclose(up.output.stream.render(), 0.25)
        assert np.allclose(down.output.stream.render(), 0.5)
        assert not gateway.providers[0].input
        wait_until(lambda: bool(gateway.providers[1].input))

        fenced_generation = up.session.playback_generation
        key.clear()
        wait_until(lambda: gateway.active == 2 and len(gateway.providers) == 3 and up.output.enabled)
        assert up.session.epoch == 1 and down.session.epoch == 0
        assert up.session.playback_generation > fenced_generation
        assert np.allclose(up.output.stream.render(), 0)
        client.portal.call(captures[INPUT_NAMES[0]].put, 0.3)
        wait_until(lambda: bool(gateway.providers[2].input))
        assert client.delete(url, headers=AUTH).json()["state"] == "closed"
        assert gateway.active == 0 and all(capture.closed for capture in captures.values())
        assert app.state.backend.session_manager.slot_holder is None


@pytest.mark.parametrize("captions_only", [False, True], ids=["meeting", "game"])
def test_cascade_translates_both_directions_and_only_synthesizes_enabled_audio(audio, monkeypatch, captions_only):
    class Cascade(FakeGateway):
        def __init__(self):
            super().__init__()
            del self.release
            self.transcribed = []
            self.synthesized = []
            self.asr_slot = asyncio.Lock()

        async def acquire(self, request):
            assert request.model_id == "resource:test-asr"
            return None, None, None, None

        async def release(self, instance, lease):
            pass

        async def transcribe(self, ctx, *, audio, language, request):
            async with self.asr_slot:
                await asyncio.sleep(0.01)
                assert np.frombuffer(audio, dtype="<i2").max() > 0
                self.transcribed.append(ctx.pipeline_id)
                return AsrObservation("Spoken phrase", language=language, is_final=True)

        async def synthesize(self, ctx, *, synthesis, request):
            text = synthesis.text
            self.synthesized.append((ctx.pipeline_id, text))
            return SynthesisResult([SynthesisChunk(b"\x00\x20" * 320, 16000, terminal=True)])

        async def shutdown(self):
            pass

    captures, _ = audio
    monkeypatch.setattr(SileroVadSegmenter, "load", lambda self: None)
    monkeypatch.setattr(SileroVadSegmenter, "_speech_probability", lambda self, samples: 0.9 if np.any(samples) else 0.0)
    monkeypatch.setattr("nola_translator_engine.recognition.speaker.SpeakerEmbedder",
                        lambda: SimpleNamespace(embed=lambda _samples: None))
    gateway = Cascade()
    app = create_app(control_token="test", gateway=gateway, enable_gateway=True)
    with TestClient(app) as client:
        body = config("cascade")
        if captions_only:
            body["downlink_output_id"] = ""
            body["downlink"]["required_outputs"] = ["source_text", "translated_text"]
            del body["downlink"]["speech_target_language"]
            body["downlink"]["pipeline"] = {key: value for key, value in body["downlink"]["pipeline"].items() if key != "tts_model"}
        response = client.post("/api/v2/meetings", json=body, headers=AUTH)
        assert response.status_code == 201, response.text
        group = next(iter(app.state.backend.meetings.values()))

        def put_utterances():
            for capture in captures.values():
                for value in [0.25] * 20 + [0] * 30:
                    capture.put(value)

        client.portal.call(put_utterances)
        outputs = [route for route in group.routes if route.output is not None]
        assert len(outputs) == (1 if captions_only else 2)
        wait_until(lambda: all(route.output.translation_samples for route in outputs))
        wait_until(lambda: any(row["direction"] == "downlink" and row["translations"]
                               for row in client.portal.call(group.snapshot)["segments"]))
        assert len(set(gateway.transcribed)) == 2
        expected = {"en:Spoken phrase"} if captions_only else {"en:Spoken phrase", "zh:Spoken phrase"}
        assert {text for _, text in gateway.synthesized} == expected
        telemetry = group.snapshot()["telemetry"]
        assert telemetry["uplink"]["source_text"] == "Spoken phrase"
        assert telemetry["uplink"]["translated_text"] == "en:Spoken phrase"
        assert telemetry["downlink"]["translated_text"] == "zh:Spoken phrase"
        if captions_only:
            assert telemetry["downlink"]["playback"] == "idle"
        assert all(telemetry[route.name]["playback"] == "playing" for route in outputs)
        assert all(np.max(route.output.stream.render()) >= 0.25 for route in outputs)
        wait_until(lambda: all(group.snapshot()["telemetry"][route.name]["playback"] == "finished" for route in outputs))
        if captions_only:
            route_path = f'/api/v2/meetings/{body["command_id"]}'
            assert client.patch(route_path, json={"paused": True}, headers=AUTH).json()["paused"]
            assert not client.patch(route_path, json={"paused": False}, headers=AUTH).json()["paused"]
            assert client.delete(route_path, headers=AUTH).json()["state"] == "closed"


def test_application_audio_does_not_monitor_original_with_one_virtual_cable(audio):
    body = config()
    gateway = Gateway()
    app = create_app(control_token="test", gateway=gateway, enable_gateway=True)
    with TestClient(app) as client:
        invalid = {**body, "command_id": str(uuid4()), "downlink_output_id": "16ch"}
        response = client.post("/api/v2/meetings", json=invalid, headers=AUTH)
        assert response.status_code == 400
        response = client.post("/api/v2/meetings", json=body, headers=AUTH)
        assert response.status_code == 201, response.text
        group = next(iter(app.state.backend.meetings.values()))
        down = next(route for route in group.routes if route.name == "downlink")
        assert down.original_since == float("inf")
        assert client.delete(f"/api/v2/meetings/{body['command_id']}", headers=AUTH).status_code == 200
