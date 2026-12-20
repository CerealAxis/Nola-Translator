"""Azure Live Interpreter using Speech universal v2 framing and open-range language ID."""

from __future__ import annotations

import asyncio
import io
import json
import re
import struct
import wave
from collections import deque
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from urllib.parse import urlencode
from uuid import uuid4

from ..recognition.aliyun import Connector, WebSocketTransport
from .s2s_provider import MAX_ACTIVE, MAX_TEXT, S2SObservation, S2SProtocolError

# Prebuilt voices work without Azure's separate personal voice approval.
_VOICES = {
    "en": "en-US-JennyNeural", "zh": "zh-CN-XiaoxiaoNeural", "zh-Hant": "zh-TW-HsiaoChenNeural",
    "ja": "ja-JP-NanamiNeural", "ko": "ko-KR-SunHiNeural", "de": "de-DE-KatjaNeural",
    "fr": "fr-FR-DeniseNeural", "es": "es-ES-ElviraNeural", "pt": "pt-BR-FranciscaNeural",
    "it": "it-IT-ElsaNeural", "ru": "ru-RU-SvetlanaNeural", "hi": "hi-IN-SwaraNeural",
    "id": "id-ID-GadisNeural", "vi": "vi-VN-HoaiMyNeural", "ar": "ar-SA-ZariyahNeural",
    "cs": "cs-CZ-VlastaNeural", "da": "da-DK-ChristelNeural", "fi": "fi-FI-NooraNeural",
    "he": "he-IL-HilaNeural", "hu": "hu-HU-NoemiNeural", "nl": "nl-NL-ColetteNeural",
    "pl": "pl-PL-ZofiaNeural", "th": "th-TH-PremwadeeNeural", "tr": "tr-TR-EmelNeural",
    "sv": "sv-SE-SofieNeural", "uk": "uk-UA-PolinaNeural",
}
SOURCES = ["auto"]
TARGETS = list(_VOICES)
_ENDPOINT = re.compile(
    r"(?i:wss://[a-z0-9][a-z0-9-]{0,62}(?<!-)\.(?:cognitiveservices\.azure\.com|stt\.speech\.microsoft\.com))"
    r"(?::443)?/stt/speech/universal/v2/?(?:\?setfeature=llm)?", re.ASCII,
)
_WAVE_HEADER = struct.pack("<4sI4s4sIHHIIHH4sI", b"RIFF", 0, b"WAVE", b"fmt ",
                           16, 1, 1, 16000, 32000, 2, 16, b"data", 0)


def supports(source: str, target: str) -> bool:
    return source in SOURCES and target in TARGETS


async def open_session(config: dict, connect: Connector) -> AzureSession:
    key = config.get("api_key")
    if not isinstance(key, str) or not re.fullmatch(r"[!-~]{1,4096}", key):
        raise S2SProtocolError("provider_credentials_required")
    endpoint = config.get("endpoint")
    if not isinstance(endpoint, str) or not _ENDPOINT.fullmatch(endpoint):
        raise S2SProtocolError("invalid_provider_endpoint")
    target = config.get("target_language")
    if not supports(config.get("source_language"), target):
        raise S2SProtocolError("unsupported_provider_language")
    language = {"zh": "zh-Hans", "zh-Hant": "zh-TW"}.get(target, target)
    voice = _VOICES[target] if "audio" in config["outputs"] else None
    # Azure's SDK sets a nominal 'from' locale for open range. The UND context drives detection.
    query = {"from": "en-US", "to": language, "scenario": "conversation"}
    if voice:
        query.update(voice=voice, features="requireVoice")
    base, _, feature = endpoint.partition("?")
    if feature:
        query["setfeature"] = "llm"
    url = base.rstrip("/") + "?" + urlencode(query)
    ws = await connect(url, {"Ocp-Apim-Subscription-Key": key, "X-ConnectionId": uuid4().hex})
    session = AzureSession(ws, language, voice)
    try:
        await asyncio.wait_for(session.configure(), timeout=12)
    except BaseException:
        await ws.close()
        raise
    return session


def _context(language: str, voice: str | None) -> dict:
    action = "Synthesize" if voice else "None"
    context = {
        "languageId": {"languages": ["UND"], "mode": "DetectContinuous", "priority": "PrioritizeLatency",
                       "onSuccess": {"action": "Recognize"}, "onUnknown": {"action": "None"}},
        "phraseDetection": {"onSuccess": {"action": "Translate"}, "onInterim": {"action": "Translate"}},
        "phraseOutput": {"interimResults": {"resultType": "None"}, "phraseResults": {"resultType": "None"}},
        "translation": {
            "onSuccess": {"action": action}, "onPassthrough": {"action": action},
            "output": {"includePassThroughResults": True, "interimResults": {"mode": "Always"}},
            "targetLanguages": [language],
        },
    }
    if voice:
        context["synthesis"] = {"defaultVoices": {language: voice}}
    return context


def _parse(message: str | bytes) -> tuple[str, dict | bytes]:
    if isinstance(message, bytes):
        end = 2 + int.from_bytes(message[:2], "big")
        if end > len(message):
            raise S2SProtocolError("invalid_provider_event")
        headers = message[2:end].decode("ascii", errors="replace")
        body = message[end:]
    else:
        headers, _, data = message.partition("\r\n\r\n")
        try:
            body = json.loads(data or "{}")
        except ValueError:
            raise S2SProtocolError("invalid_provider_event") from None
        if not isinstance(body, dict) or body.get("error"):
            raise S2SProtocolError("translation_provider_error")
    for line in headers.splitlines():
        name, _, value = line.partition(":")
        if name.strip().lower() == "path":
            path = value.strip().lower()
            if path.endswith("error"):
                raise S2SProtocolError("translation_provider_error")
            if (path in ("audio", "translation.synthesis")) != isinstance(body, bytes):
                raise S2SProtocolError("invalid_provider_event")
            return path, body
    raise S2SProtocolError("invalid_provider_event")


class AzureSession:
    def __init__(self, ws: WebSocketTransport, language: str, voice: str | None):
        self.ws = ws
        self.context = _context(language, voice)
        self.speech = bool(voice)
        self.closed = self.finishing = False
        self.lock = asyncio.Lock()
        self.request = uuid4().hex
        self.segment = uuid4().hex
        self.input_samples = self.turn_ms = 0
        self.synthesis: deque[str] = deque()
        self.audio_complete = False
        self.chunk = 0
        self.rate = 16000

    async def send(self, path: str, body: dict | bytes, content_type: str = ""):
        timestamp = datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        header = f"Path: {path}\r\nX-RequestId: {self.request}\r\nX-Timestamp: {timestamp}\r\n"
        if isinstance(body, dict):
            await self.ws.send(header + "Content-Type: application/json\r\n\r\n" + json.dumps(body))
        else:
            if content_type:
                header += f"Content-Type: {content_type}\r\n"
            encoded = header.encode("ascii")
            await self.ws.send(len(encoded).to_bytes(2, "big") + encoded + body)

    async def start_turn(self):
        await self.send("speech.context", self.context)
        await self.send("audio", _WAVE_HEADER, "audio/x-wav")

    async def configure(self):
        await self.send("speech.config", {
            "context": {"system": {"name": "Nola", "lang": "Python"}}, "recognition": "conversation",
        })
        await self.start_turn()
        path, _ = _parse(await self.ws.recv())
        if path != "turn.start":
            raise S2SProtocolError("translation_setup_failed")

    async def append_audio(self, pcm: bytes):
        async with self.lock:
            if self.closed or self.finishing:
                raise S2SProtocolError("translation_closed")
            if len(pcm) % 2:
                raise S2SProtocolError("translation_audio_invalid")
            if pcm:
                self.input_samples += len(pcm) // 2
                await self.send("audio", pcm)

    async def finish(self):
        async with self.lock:
            if not self.finishing and not self.closed:
                self.finishing = True
                await self.send("audio", b"")

    async def close(self):
        if not self.closed:
            self.closed = True
            await self.ws.close()

    def captions(self, path: str, data: dict):
        final = path == "translation.phrase" or "SpeechPhrase" in data
        phrase = data.get("SpeechPhrase") or data.get("SpeechHypothesis") or data
        translation = data.get("Translation", data)
        if not isinstance(phrase, dict) or not isinstance(translation, dict):
            raise S2SProtocolError("invalid_provider_event")
        if phrase.get("RecognitionStatus") == "Error" or translation.get("TranslationStatus") in ("Error", 1):
            raise S2SProtocolError("translation_provider_error")
        source = phrase.get("DisplayText") or phrase.get("Text")
        results = translation.get("Translations") or []
        if not isinstance(results, list) or (results and not isinstance(results[0], dict)):
            raise S2SProtocolError("invalid_provider_event")
        target = (results[0].get("DisplayText") or results[0].get("Text")) if results else None
        if any(t is not None and (not isinstance(t, str) or len(t) > MAX_TEXT) for t in (source, target)):
            raise S2SProtocolError("invalid_provider_event")
        if source:
            locale = (phrase.get("PrimaryLanguage") or {}).get("Language", "")
            language = "zh-Hant" if locale in ("zh-TW", "zh-Hant") else locale.split("-")[0]
            start = self.turn_ms + phrase.get("Offset", 0) // 10000
            end = start + phrase["Duration"] // 10000 if final and "Duration" in phrase else None
            yield S2SObservation("source", self.segment, text=source, final=final, speech_stopped=final,
                                 language=language or None, started_at_ms=start, ended_at_ms=end)
        if target:
            yield S2SObservation("target", self.segment, self.segment, source_ids=(self.segment,),
                                 text=target, final=final)
        if final:
            if self.speech and target and not self.audio_complete:
                if len(self.synthesis) >= MAX_ACTIVE:
                    raise S2SProtocolError("invalid_provider_event")
                self.synthesis.append(self.segment)
            elif source or target:
                yield S2SObservation("response", response_id=self.segment, status="completed")
            self.segment = uuid4().hex
            self.audio_complete = False

    def audio(self, pcm: bytes):
        if pcm.startswith(b"RIFF"):
            # Streaming headers may leave the RIFF length at zero until the stream closes.
            if len(pcm) >= 12 and pcm[4:8] == bytes(4):
                pcm = pcm[:4] + (len(pcm) - 8).to_bytes(4, "little") + pcm[8:]
            stream = io.BytesIO(pcm)
            try:
                with wave.open(stream, "rb") as wav:
                    if wav.getnchannels() != 1 or wav.getsampwidth() != 2:
                        raise S2SProtocolError("translation_audio_invalid")
                    self.rate = wav.getframerate()
                    pcm = stream.read()
            except (wave.Error, EOFError):
                raise S2SProtocolError("translation_audio_invalid") from None
        if len(pcm) % 2:
            raise S2SProtocolError("translation_audio_invalid")
        if pcm:
            segment = self.synthesis[0] if self.synthesis else self.segment
            yield S2SObservation("audio", segment, segment, source_ids=(segment,), pcm=pcm,
                                 sample_rate=self.rate, chunk_seq=self.chunk)
            self.chunk += 1

    async def observations(self) -> AsyncIterator[S2SObservation]:
        while not self.closed:
            path, body = _parse(await self.ws.recv())
            if path in ("translation.response", "translation.hypothesis", "translation.phrase"):
                for event in self.captions(path, body):
                    yield event
            elif self.speech and path in ("audio", "translation.synthesis"):
                for event in self.audio(body):
                    yield event
            elif path in ("audio.end", "translation.synthesis.end"):
                if body.get("SynthesisStatus") == "Error":
                    raise S2SProtocolError("translation_provider_error")
                if self.synthesis:
                    yield S2SObservation("response", response_id=self.synthesis.popleft(), status="completed")
                elif self.chunk:
                    self.audio_complete = True
                self.chunk = 0
            elif path == "turn.end":
                while self.synthesis:
                    yield S2SObservation("response", response_id=self.synthesis.popleft(), status="completed")
                async with self.lock:
                    if self.finishing or self.closed:
                        return
                    self.turn_ms = self.input_samples // 16
                    self.audio_complete = False
                    self.chunk = 0
                    self.request = uuid4().hex
                    await self.start_turn()
