"""Dedicated continuous translation WebSockets."""

from __future__ import annotations

import asyncio
import base64
import json
import re
from collections.abc import AsyncIterator
from uuid import uuid4

import numpy as np

from ..recognition.aliyun import Connector, WebSocketTransport, connect_websocket
from . import azure_s2s, doubao_s2s
from .gateway.capabilities import ModelKind, Operation
from .s2s_provider import S2SObservation, S2SProtocolError

OPENAI = "gpt-realtime-translate"
GEMINI = "gemini-4-live-translate"
DOUBAO = doubao_s2s.RESOURCE
AZURE = "azure-live-interpreter"
SERVICES = {DOUBAO: doubao_s2s, AZURE: azure_s2s}
TARGETS = {
    **{model: service.TARGETS for model, service in SERVICES.items()},
    OPENAI: "en zh ja ko de fr es pt it ru hi id vi".split(),
    GEMINI: "en zh ja ko de fr es pt it ru hi id vi ar cs da fi he hu nl pl th tr sv uk".split(),
}
PROVIDERS = {OPENAI: "openai", GEMINI: "gemini", DOUBAO: "doubao", AZURE: "azure"}


class LiveTranslationAdapter:
    adapter_id = "dedicated-live-translation"
    kinds = frozenset({ModelKind.S2S})
    operations = frozenset({Operation.S2S_SESSION})

    def __init__(self, connector: Connector = connect_websocket):
        self.connect = connector

    async def open(self, instance, ctx, *, config: dict):
        model = instance.definition.model_id
        target = config["target_language"]
        key = config.get("api_key")
        if not isinstance(key, str) or not re.fullmatch(r"[!-~]{1,4096}", key):
            raise S2SProtocolError("provider_credentials_required")
        if service := SERVICES.get(model):
            if not service.supports(config.get("source_language"), target):
                raise S2SProtocolError("unsupported_provider_language")
            from websockets.exceptions import WebSocketException
            try:
                return await service.open_session(config, self.connect)
            except (OSError, WebSocketException, ValueError) as error:
                raise S2SProtocolError("translation_setup_failed") from error
        if target not in TARGETS.get(model, ()) or config.get("source_language") != "auto":
            raise S2SProtocolError("unsupported_provider_language")
        if model == OPENAI:
            url = f"wss://api.openai.com/v1/realtime/translations?model={OPENAI}"
            headers = {"Authorization": "Bearer " + key}
        else:
            url = ("wss://generativelanguage.googleapis.com/ws/"
                   "google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent")
            headers = {"x-goog-api-key": key}
        ws = await self.connect(url, headers)
        session = LiveTranslationSession(ws, model, "audio" in config["outputs"])
        try:
            await asyncio.wait_for(session.configure(target), timeout=12)
        except BaseException:
            await ws.close()
            raise
        return session


class LiveTranslationSession:
    def __init__(self, ws: WebSocketTransport, model: str, speech: bool):
        self.ws = ws
        self.openai = model == OPENAI
        self.speech = speech
        self.closed = False
        self.finishing = asyncio.Event()
        self.tail = np.empty(0, dtype="<i2")
        self.input_samples = 0
        self.reset()

    def reset(self):
        self.segment = uuid4().hex
        self.segment_start_ms = self.input_samples // 16
        self.last_source = self.source = ""
        self.last_translation = self.translation = ""
        self.chunk = 0
        self.language = None

    async def send(self, message):
        await self.ws.send(json.dumps(message, separators=(",", ":")))

    async def read(self):
        event = json.loads(await self.ws.recv())
        if not isinstance(event, dict) or "error" in event or event.get("type") == "error":
            raise S2SProtocolError("translation_provider_error")
        return event

    async def configure(self, target):
        if self.openai:
            if (await self.read()).get("type") != "session.created":
                raise S2SProtocolError("translation_setup_failed")
            audio = {"input": {"transcription": {"model": "gpt-realtime-whisper"}},
                     "output": {"language": target}}
            await self.send({"type": "session.update", "session": {"audio": audio}})
            if (await self.read()).get("type") != "session.updated":
                raise S2SProtocolError("translation_setup_failed")
        else:
            language = {"zh": "zh-Hans", "pt": "pt-BR"}.get(target, target)
            await self.send({"setup": {
                "model": f"models/{GEMINI}",
                "inputAudioTranscription": {}, "outputAudioTranscription": {},
                "generationConfig": {
                    "responseModalities": ["AUDIO"],
                    "translationConfig": {"targetLanguageCode": language, "echoTargetLanguage": False},
                    "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": "Kore"}}},
                },
            }})
            if "setupComplete" not in await self.read():
                raise S2SProtocolError("translation_setup_failed")

    async def append_audio(self, pcm: bytes):
        if self.finishing.is_set():
            raise S2SProtocolError("translation_closed")
        self.input_samples += len(pcm) // 2
        if self.openai:
            # Keep the interpolation point spanning successive 16 kHz chunks.
            samples = np.concatenate((self.tail, np.frombuffer(pcm, dtype="<i2")))
            pairs = (len(samples) - 1) // 2
            self.tail = samples[2 * pairs:].copy()
            if not pairs:
                return
            out = np.interp(np.arange(3 * pairs) * (2 / 3), np.arange(len(samples)), samples)
            await self.send_audio(out.round().astype("<i2").tobytes())
        else:
            await self.send_audio(pcm)

    async def send_audio(self, pcm):
        data = base64.b64encode(pcm).decode("ascii")
        if self.openai:
            await self.send({"type": "session.input_audio_buffer.append", "audio": data})
        else:
            await self.send({"realtimeInput": {"audio": {"mimeType": "audio/pcm;rate=16000", "data": data}}})

    async def finish(self):
        if self.finishing.is_set():
            return
        if self.openai:
            if len(self.tail):
                await self.send_audio(np.interp(np.arange(round(1.5 * len(self.tail))) * (2 / 3),
                                               np.arange(len(self.tail)), self.tail).round().astype("<i2").tobytes())
            await self.send({"type": "session.close"})
        else:
            await self.send({"realtimeInput": {"audioStreamEnd": True}})
        self.finishing.set()

    async def close(self):
        if not self.closed:
            self.closed = True
            await self.ws.close()

    def snapshot(self, final=False):
        # These are stream-clock groups, not time-aligned words supplied by the service.
        if self.source.strip() and (final or self.last_source != self.source):
            self.last_source = self.source
            yield S2SObservation("source", self.segment, text=self.source, final=final,
                                 language=self.language, speech_stopped=final, started_at_ms=self.segment_start_ms)
        if self.translation.strip() and (final or self.last_translation != self.translation):
            self.last_translation = self.translation
            yield S2SObservation("target", self.segment, self.segment, text=self.translation,
                                 source_ids=(self.segment,), final=final)
        if final:
            yield S2SObservation("response", response_id=self.segment, status="completed")
            self.reset()

    def audio(self, encoded):
        pcm = base64.b64decode(encoded, validate=True)
        if not pcm or len(pcm) % 2:
            raise S2SProtocolError("translation_audio_invalid")
        event = S2SObservation("audio", self.segment, self.segment, source_ids=(self.segment,),
                               pcm=pcm, chunk_seq=self.chunk, sample_rate=24000)
        self.chunk += 1
        return event

    async def observations(self) -> AsyncIterator[S2SObservation]:
        pending = asyncio.create_task(self.read())
        finishing = asyncio.create_task(self.finishing.wait())
        try:
            while True:
                if not self.openai:
                    if not self.finishing.is_set():
                        await asyncio.wait([pending, finishing], return_when=asyncio.FIRST_COMPLETED)
                    if self.finishing.is_set() and not pending.done():
                        done, _ = await asyncio.wait([pending], timeout=5)
                        if not done:
                            for item in self.snapshot(True):
                                yield item
                            return
                data = await pending
                audio = []
                changed = False
                if self.openai:
                    kind = data.get("type")
                    if kind == "session.closed":
                        for item in self.snapshot(True):
                            yield item
                        return
                    if kind == "session.input_transcript.delta":
                        self.source += data["delta"]
                        changed = True
                    elif kind == "session.output_transcript.delta":
                        self.translation += data["delta"]
                        changed = True
                    elif kind == "session.output_audio.delta":
                        audio.append(data["delta"])
                    final = False
                else:
                    content = data.get("serverContent", {})
                    source = content.get("inputTranscription", {})
                    self.language = source.get("languageCode", self.language)
                    self.source += source.get("text", "")
                    self.translation += content.get("outputTranscription", {}).get("text", "")
                    changed = bool(source or content.get("outputTranscription"))
                    for part in content.get("modelTurn", {}).get("parts", []):
                        inline = part.get("inlineData")
                        if inline and inline.get("mimeType", "").startswith("audio/pcm"):
                            audio.append(inline["data"])
                    final = content.get("turnComplete") or content.get("interrupted")
                if changed and self.source.strip() and self.translation.strip():
                    final = final or bool(re.search(r"(?:[。？！!?]|(?<!\d)\.)\s*$", self.translation))
                pending = asyncio.create_task(self.read())
                if changed and not final:
                    for item in self.snapshot():
                        yield item
                if self.speech:
                    for encoded in audio:
                        yield self.audio(encoded)
                if final or (changed and max(len(self.source), len(self.translation)) > 4000):
                    for item in self.snapshot(True):
                        yield item
        finally:
            for task in (pending, finishing):
                task.cancel()
            await asyncio.gather(pending, finishing, return_exceptions=True)
