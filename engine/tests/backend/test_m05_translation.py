"""M05 snapshot translation scheduling without model or network access."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace

import pytest

from nola_translator_engine.backend.gateway.capabilities import GatewayError, GatewayErrorCode, TranslationPolicy
from nola_translator_engine.backend.gateway.operations import TranslationResult
from nola_translator_engine.backend.translation_pipeline import TranslationScheduler
from nola_translator_engine.backend.glossary import RealtimeGlossary, RealtimeGlossaryUpdate


class FakeGateway:
    def __init__(self, *, policy: TranslationPolicy | None = None) -> None:
        self.entry = SimpleNamespace(
            definition=SimpleNamespace(
                capabilities=SimpleNamespace(
                    translation_policy=policy or TranslationPolicy(),
                    model_revision="rev-1",
                    adapter_revision="adapter-1",
                )
            ),
            configuration=SimpleNamespace(revision=3),
        )
        self.matches = []
        self.calls = []
        self.started = asyncio.Event()
        self.release = asyncio.Event()
        self.block = False
        self.match_error: Exception | None = None

    def match(self, request):
        self.matches.append(request)
        if self.match_error:
            raise self.match_error
        return SimpleNamespace(entry=self.entry)

    async def translate(self, ctx, *, text, source, target, request):
        self.calls.append((ctx, text, source, target, request))
        self.started.set()
        if self.block:
            await self.release.wait()
        return TranslationResult(text=f"{target}:{text}", source=source, target=target)


def source(segment_id: str, revision: int, text: str, *, state: str = "stable") -> dict:
    return {
        "segment_id": segment_id,
        "source_revision": revision,
        "text": text,
        "language": "en",
        "text_state": state,
    }


def make_scheduler(gateway: FakeGateway, events: list[tuple[str, dict]], **kwargs) -> TranslationScheduler:
    return TranslationScheduler(
        gateway,
        session_id="session-1",
        pipeline_id="pipeline-1",
        epoch=2,
        model_id="model:pinned-mt",
        target_languages=["zh"],
        event_sink=lambda event, payload: events.append((event, payload)),
        preview_interval_ms=0,
        preview_max_wait_ms=0,
        **kwargs,
    )


async def test_failed_committed_translation_uses_separate_fallback_credentials():
    class Gateway(FakeGateway):
        async def translate(self, ctx, *, text, source, target, request):
            if request.model_id == "model:pinned-mt":
                raise GatewayError(GatewayErrorCode.PROVIDER_ERROR, stage="mt", message="primary unavailable")
            assert request.model_id == "fallback" and not request.source_is_provisional
            assert ctx.provider_options == {"api_key": "backup-key"}
            return await super().translate(ctx, text=text, source=source, target=target, request=request)

    events = []
    scheduler = make_scheduler(Gateway(), events, fallback_model_id="fallback",
                               fallback_provider_options={"api_key": "backup-key"}, latency_detection=True)
    try:
        await scheduler.source_final(source("s1", 1, "Hello"))
        await asyncio.wait_for(scheduler.wait_idle(), 1)
        commits = [payload["text"] for event, payload in events if event == "translation_committed"]
        assert commits == ["zh:Hello"]
        start, ready = [payload for event, payload in events if event == "latency_observation"]
        assert (start["kind"], ready["kind"]) == ("translation_started", "translation_ready")
        assert start["provider"] == ready["provider"] == "fallback"
        assert start["segment_id"] == ready["segment_id"] == "s1"
        assert ready["at_ms"] >= start["at_ms"]
    finally:
        await scheduler.close()


@pytest.mark.asyncio
async def test_glossary_edit_fences_pending_final_and_keeps_other_target_private():
    glossary = RealtimeGlossary()

    def update(revision, target):
        return glossary.update(RealtimeGlossaryUpdate.model_validate({"revision": revision, "libraries": [[
            {"source": "A小", "target": target, "caseSensitive": True, "targetLanguage": "zh", "mode": "fixed"},
            {"source": "A小", "target": "A Short", "caseSensitive": True, "targetLanguage": "en", "mode": "fixed"},
        ]]}))

    assert update(1, "旧译")
    gateway, events = FakeGateway(), []
    gateway.block = True
    scheduler = make_scheduler(gateway, events, glossary=glossary)
    try:
        await scheduler.source_final(source("s1", 1, "A小"))
        await asyncio.wait_for(gateway.started.wait(), 1)
        assert update(2, "新译")
        await scheduler.refresh_glossary()
        assert not update(1, "失效")
        gateway.release.set()
        await asyncio.wait_for(scheduler.wait_idle(), 1)
        assert [[term.target for term in ctx.translation_context["glossary"]] for ctx, *_ in gateway.calls] == [["旧译"], ["新译"]]
        assert sum(event == "translation_committed" for event, _ in events) == 1
        assert update(3, "后来改名")
        await scheduler.refresh_glossary()
        await scheduler.source_final(source("s2", 1, "No match."))
        await asyncio.wait_for(scheduler.wait_idle(), 1)
        assert len(gateway.calls) == 3 and "glossary" not in gateway.calls[-1][0].translation_context
    finally:
        gateway.release.set()
        await scheduler.close()
