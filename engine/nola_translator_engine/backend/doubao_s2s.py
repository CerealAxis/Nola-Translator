"""Doubao AST v2 simultaneous translation over binary Protobuf WebSockets."""

from __future__ import annotations

import asyncio
import re
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from functools import cache
from uuid import uuid4

from ..recognition.aliyun import Connector, WebSocketTransport
from .s2s_provider import LANGUAGE_ALIASES, MAX_ACTIVE, MAX_TEXT, S2SObservation, S2SProtocolError

ENDPOINT = "wss://openspeech.bytedance.com/api/v4/ast/v2/translate"
RESOURCE = "volc.service_type.10053"
TARGETS = "zh en es pt de fr id ja ru it ko ar ms th vi tl".split()
SOURCES = ["auto", *TARGETS]
PACKET_BYTES = 2560  # 80 ms of mono PCM16 at 16 kHz

START_SESSION, FINISH_SESSION, TASK_REQUEST = 100, 102, 200
SESSION_STARTED, SESSION_CANCELED, SESSION_FINISHED, SESSION_FAILED = 150, 151, 152, 153
SOURCE_START, SOURCE_TEXT, SOURCE_END = 650, 651, 652
TARGET_START, TARGET_TEXT, TARGET_END = 653, 654, 655
TTS_START, TTS_END, TTS_AUDIO = 350, 351, 352


def supports(source: str, target: str) -> bool:
    return (source in SOURCES and target in TARGETS and source != target
            and (source in ("zh", "en") or target in ("zh", "en")))


@cache
def _messages():
    # Only the fields used from Volcengine's ast_service, au_base and rpcmeta protos.
    from google.protobuf import descriptor_pool, message_factory
    from google.protobuf.descriptor_pb2 import FieldDescriptorProto as Field, FileDescriptorProto

    schema = FileDescriptorProto(name="doubao_ast.proto", syntax="proto3")
    string, integer, binary = Field.TYPE_STRING, Field.TYPE_INT32, Field.TYPE_BYTES

    def message(name, *fields):
        msg = schema.message_type.add(name=name)
        for number, key, kind in fields:
            prop = msg.field.add(name=key, number=number)
            if isinstance(kind, str):
                prop.type, prop.type_name = Field.TYPE_MESSAGE, "." + kind
            else:
                prop.type = kind

    message("RequestMeta", (6, "session_id", string))
    message("ResponseMeta", (3, "status_code", integer))
    message("Audio", (4, "format", string), (5, "codec", string), (7, "rate", integer),
            (8, "bits", integer), (9, "channel", integer), (14, "binary_data", binary))
    message("ReqParams", (1, "mode", string), (2, "source_language", string),
            (3, "target_language", string), (6, "enable_source_language_detect", Field.TYPE_BOOL))
    message("TranslateRequest", (1, "request_meta", "RequestMeta"), (2, "event", integer),
            (4, "source_audio", "Audio"), (5, "target_audio", "Audio"), (6, "request", "ReqParams"))
    message("TranslateResponse", (1, "response_meta", "ResponseMeta"), (2, "event", integer),
            (3, "data", binary), (4, "text", string), (5, "start_time", integer),
            (6, "end_time", integer), (10, "detected_language", string))
    types = descriptor_pool.DescriptorPool().Add(schema).message_types_by_name
    return (message_factory.GetMessageClass(types["TranslateRequest"]),
            message_factory.GetMessageClass(types["TranslateResponse"]))


async def open_session(config: dict, connect: Connector) -> DoubaoSession:
    key = config.get("api_key")
    if not isinstance(key, str) or not re.fullmatch(r"[!-~]{1,4096}", key):
        raise S2SProtocolError("provider_credentials_required")
    if config.get("endpoint") and config["endpoint"] != ENDPOINT:
        raise S2SProtocolError("invalid_provider_endpoint")
    source, target = config["source_language"], config["target_language"]
    if not supports(source, target):
        raise S2SProtocolError("unsupported_provider_language")
    ws = await connect(ENDPOINT, {"X-Api-Key": key, "X-Api-Resource-Id": RESOURCE})
    try:
        session = DoubaoSession(ws, "audio" in config["outputs"])
        await asyncio.wait_for(session.configure(source, target), timeout=12)
        return session
    except BaseException:
        await ws.close()
        raise


@dataclass
class _Segment:
    item_id: str = field(default_factory=lambda: uuid4().hex)
    source: str = ""
    target: str = ""
    start_ms: int | None = None
    chunks: int = 0


class DoubaoSession:
    def __init__(self, ws: WebSocketTransport, speech: bool):
        self.ws = ws
        self.speech = speech
        self.session_id = str(uuid4())
        self.request, self.response = _messages()
        self.pending = bytearray()
        self.finished = self.closed = False

    async def _send(self, event: int, **fields):
        packet = self.request(event=event, request_meta={"session_id": self.session_id}, **fields)
        await self.ws.send(packet.SerializeToString())

    async def _read(self):
        from google.protobuf.message import DecodeError

        raw = await self.ws.recv()
        if not isinstance(raw, bytes):
            raise S2SProtocolError("invalid_provider_event")
        try:
            packet = self.response.FromString(raw)
        except DecodeError:
            raise S2SProtocolError("invalid_provider_event") from None
        if not packet.event or len(packet.text) > MAX_TEXT:
            raise S2SProtocolError("invalid_provider_event")
        if (packet.response_meta.status_code not in (0, 20000000)
                or packet.event in (SESSION_CANCELED, SESSION_FAILED)):
            raise S2SProtocolError("translation_provider_error")
        return packet

    async def configure(self, source: str, target: str):
        await self._send(
            START_SESSION,
            source_audio=dict(format="wav", codec="raw", rate=16000, bits=16, channel=1),
            target_audio=dict(format="pcm", rate=16000) if self.speech else None,
            request=dict(mode="s2s" if self.speech else "s2t",
                         source_language=LANGUAGE_ALIASES.get(source, source),
                         target_language=LANGUAGE_ALIASES.get(target, target),
                         enable_source_language_detect=True),
        )
        if (await self._read()).event != SESSION_STARTED:
            raise S2SProtocolError("translation_setup_failed")

    async def append_audio(self, pcm: bytes):
        if self.finished or self.closed:
            raise S2SProtocolError("translation_closed")
        if len(pcm) % 2:
            raise S2SProtocolError("translation_audio_invalid")
        self.pending.extend(pcm)
        while len(self.pending) >= PACKET_BYTES:
            chunk = bytes(self.pending[:PACKET_BYTES])
            del self.pending[:PACKET_BYTES]
            await self._send(TASK_REQUEST, source_audio={"binary_data": chunk})

    async def finish(self):
        if self.finished or self.closed:
            return
        self.finished = True
        if self.pending:
            await self._send(TASK_REQUEST, source_audio={"binary_data": bytes(self.pending)})
            self.pending.clear()
        await self._send(FINISH_SESSION)

    async def close(self):
        if not self.closed:
            self.closed = True
            await self.ws.close()

    async def observations(self) -> AsyncIterator[S2SObservation]:
        # AST orders sentences within each stream, but source subtitles can run
        # ahead of translation and TTS. No common sentence ID is sent on the wire.
        positions = {"source": 0, "target": 0}
        if self.speech:
            positions["audio"] = 0
        segments: dict[int, _Segment] = {}
        while True:
            packet = await self._read()
            event = packet.event
            if event == SESSION_FINISHED:
                for segment in segments.values():
                    yield S2SObservation("response", response_id=segment.item_id, status="completed")
                return
            if event in (SOURCE_START, SOURCE_TEXT, SOURCE_END):
                kind = "source"
            elif event in (TARGET_START, TARGET_TEXT, TARGET_END):
                kind = "target"
            elif self.speech and event in (TTS_START, TTS_AUDIO, TTS_END):
                kind = "audio"
            else:
                continue
            index = positions[kind]
            if index not in segments:
                if len(segments) >= MAX_ACTIVE:
                    raise S2SProtocolError("invalid_provider_event")
                segments[index] = _Segment()
            segment = segments[index]
            item = segment.item_id
            final = event in (SOURCE_END, TARGET_END, TTS_END)
            if kind == "source":
                if event == SOURCE_START or packet.start_time:
                    segment.start_ms = packet.start_time
                segment.source = packet.text or segment.source
                if segment.source.strip():
                    yield S2SObservation("source", item, text=segment.source, final=final,
                                         speech_stopped=final, language=packet.detected_language or None,
                                         started_at_ms=segment.start_ms, ended_at_ms=packet.end_time or None)
            elif kind == "target":
                segment.target = packet.text or segment.target
                if segment.target.strip():
                    yield S2SObservation("target", item, item, text=segment.target,
                                         source_ids=(item,), final=final)
            elif packet.data:
                if len(packet.data) % 2:
                    raise S2SProtocolError("translation_audio_invalid")
                yield S2SObservation("audio", item, item, source_ids=(item,), pcm=packet.data,
                                     chunk_seq=segment.chunks, sample_rate=16000, audio_done=final)
                segment.chunks += 1
            if final:
                positions[kind] += 1
                if min(positions.values()) > index:
                    del segments[index]
                    yield S2SObservation("response", response_id=item, status="completed")
