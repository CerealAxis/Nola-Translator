"""ModelGateway facade: resolve → match → acquire lease → call → release
(doc 08 §4/§9).

The gateway is a module inside the FastAPI backend, not a separate process that
must be reached over HTTP (decision: "Model Gateway is an independent module in
the same backend"). It is the single owner of model instances, leases, resource
admission and capability arbitration. Business code asks for an *operation* with
languages/output requirements and never branches on a model name.
"""

from __future__ import annotations

import time
from contextlib import asynccontextmanager
from dataclasses import dataclass, field, replace
from typing import Any, Callable, Iterable

from ...debug_log import write as write_debug
from .adapters import Adapter, AdapterRegistry, CloudAsrAdapter, LocalWorkerAdapter
from .capabilities import (
    CallContext,
    GatewayError,
    GatewayErrorCode,
    ModelCapabilities,
    ModelKind,
    Operation,
    OperationProfile,
    VoiceDescriptor,
)
from .definitions import InstanceState, ModelDefinition, ModelInstance, ProviderConfiguration
from .lifecycle import InstanceManager, Lease
from .operations import (
    AsrObservation,
    SynthesisResult,
    TranslationResult,
)
from .performance import PerformanceHistory
from .resources import ConcurrencyGate, ResourceAdmission, ResourceExhausted
from .worker import LocalModelWorker
from ..tts_contracts import SynthesisRequest, PresetVoice, ReferenceVoice, DesignVoice, hydrate_reference, tts_language_matches
from .operations import VoiceInventoryOperation


# ---------------------------------------------------------------------------
# Registry
# ---------------------------------------------------------------------------


@dataclass
class RegistryEntry:
    definition: ModelDefinition
    configuration: ProviderConfiguration
    enabled: bool = True


class ModelRegistry:
    """Model definitions + provider configurations. Resolution by id/kind only;
    a provider or model name is never used to pick an adapter at call time."""

    def __init__(self) -> None:
        self._entries: dict[str, RegistryEntry] = {}

    def register(self, definition: ModelDefinition, configuration: ProviderConfiguration, *, enabled: bool = True) -> None:
        if not configuration.is_cloud and definition.capabilities.adapter_id == "local-call":
            crisp = configuration.runtime in ("crisp", "crisp-asr", "crisp-tts")
            definition.capabilities.concurrency.max_active_requests = 1 if crisp else 5
            definition.capabilities.concurrency.batching = not crisp and configuration.runtime in (
                "pytorch", "llama", "transformers-causal", "transformers-seq2seq", "transformers-tts",
            )
        definition.capabilities.validate_kinds()
        self._entries[definition.model_id] = RegistryEntry(definition, configuration, enabled)

    def get(self, model_id: str) -> RegistryEntry | None:
        return self._entries.get(model_id)

    def entries(self) -> list[RegistryEntry]:
        """All registered entries (enabled or not) for management reporting."""

        return list(self._entries.values())

    def set_enabled(self, model_id: str, enabled: bool) -> None:
        entry = self._entries.get(model_id)
        if entry is not None:
            entry.enabled = enabled

    def candidates(self, operation: Operation) -> list[RegistryEntry]:
        return [
            entry
            for entry in self._entries.values()
            if entry.enabled and entry.definition.supports(operation)
        ]


# ---------------------------------------------------------------------------
# Match request / result
# ---------------------------------------------------------------------------


@dataclass
class MatchRequest:
    operation: Operation
    source_language: str | None = None
    target_language: str | None = None
    required_outputs: list[str] = field(default_factory=list)
    optional_outputs: list[str] = field(default_factory=list)
    accept_preview: bool = True
    source_is_provisional: bool = False
    #: Hard requirements: unknown does not satisfy them (doc 08 §4 step 5).
    require_streaming_input: bool | None = None
    require_streaming_output: bool | None = None
    require_cancellation: bool = False
    require_timestamps: bool | None = None
    device: str | None = None
    #: Pin a specific model id (e.g. the user's explicit selection).
    model_id: str | None = None


@dataclass
class MatchResult:
    entry: RegistryEntry
    profile: OperationProfile
    unmet_optional: list[str] = field(default_factory=list)


class ModelGateway:
    def __init__(
        self,
        *,
        registry: ModelRegistry | None = None,
        adapters: AdapterRegistry | None = None,
        admission: ResourceAdmission | None = None,
        manager: InstanceManager | None = None,
        worker_factory: Callable[[], LocalModelWorker] = LocalModelWorker,
        resolve_configuration: Callable[[RegistryEntry], ProviderConfiguration] = lambda entry: entry.configuration,
    ) -> None:
        self.registry = registry or ModelRegistry()
        self.adapters = adapters or AdapterRegistry()
        self.admission = admission or ResourceAdmission()
        self.concurrency = ConcurrencyGate()
        self.performance = PerformanceHistory()
        self._worker_factory = worker_factory
        self._resolve_configuration = resolve_configuration
        self.compute_options: dict[str, Any] = {}
        loader = _WorkerLoader(self)
        self.manager = manager or InstanceManager(loader, self.admission)

    # -- capability matching (doc 08 §4) ------------------------------------

    def match(self, request: MatchRequest) -> MatchResult:
        entries: Iterable[RegistryEntry]
        if request.model_id is not None:
            entry = self.registry.get(request.model_id)
            entries = [entry] if entry is not None and entry.enabled and entry.definition.supports(request.operation) else []
        else:
            entries = self.registry.candidates(request.operation)

        reasons: list[str] = []
        for entry in entries:
            capabilities = entry.definition.capabilities
            adapter = self.adapters.resolve(request.operation, capabilities.adapter_id)
            if adapter is None:
                reasons.append(f"{entry.definition.model_id}: adapter {capabilities.adapter_id} unavailable")
                continue
            profile = capabilities.profile(request.operation)
            if profile is None:
                # Fall back to a permissive profile only when the definition
                # declared the operation but no profile detail.
                profile = OperationProfile()
            problem = _check_match(capabilities, profile, adapter, request)
            if problem is None:
                unmet = _unmet_optional(profile, request)
                return MatchResult(entry=entry, profile=profile, unmet_optional=unmet)
            reasons.append(f"{entry.definition.model_id}: {problem}")

        raise GatewayError(
            GatewayErrorCode.CAPABILITY_MISMATCH,
            stage="match",
            message="no model satisfies the request — " + ("; ".join(reasons) or "no enabled candidates"),
            fatal_scope="request",
        )

    # -- lease + call -------------------------------------------------------

    async def acquire(self, request: MatchRequest) -> tuple[ModelInstance, Lease, Adapter, MatchResult]:
        matched = self.match(request)
        definition = matched.entry.definition
        adapter = self.adapters.require(request.operation, definition.capabilities.adapter_id)
        configuration = self._resolve_configuration(matched.entry)
        await self.manager.retire_other_configurations(definition.model_id, configuration.identity_key())
        instance, lease = await self.manager.acquire(definition, configuration)
        return instance, lease, adapter, matched

    async def _enter(self, instance: ModelInstance, ctx: CallContext | None = None) -> float:
        realtime = ctx is None or ctx.task_mode == "realtime"
        crisp = not instance.configuration.is_cloud and instance.configuration.runtime in ("crisp", "crisp-asr", "crisp-tts")
        limit = 1 if realtime or crisp else max(1, ctx.max_concurrency)
        if not instance.configuration.is_cloud and limit > 1:
            compute = instance.configuration.compute_options.get("compute", {})
            slot_mb = compute.get("contextSize", 8192) / 4 if instance.configuration.runtime == "llama" else 1024
            try:
                self.admission.reserve_parallel(instance.instance_id, instance.configuration.device, limit, slot_mb)
            except ResourceExhausted as error:
                raise GatewayError(GatewayErrorCode.RESOURCE_EXHAUSTED, stage="admission",
                                   provider_code="memory_budget", message="Insufficient memory for concurrency") from error
        return await self.concurrency.acquire(instance.instance_id, limit, realtime=realtime)

    def _exit(self, instance: ModelInstance) -> None:
        self.concurrency.release(instance.instance_id)

    async def release(self, instance: ModelInstance, lease: Lease) -> None:
        await self.manager.release(lease)
        # Screen sessions hold an explicit lease. Comic-only models can be large
        # and must leave memory before loading the next stage.
        if instance.definition.supports(Operation.VISION) and not instance.active_leases:
            await self.manager.retire(instance)
        # A worker that exited while a lease was held must fail the instance so
        # the next acquire rebuilds it rather than serving a dead handle.
        worker = instance.handle
        if isinstance(worker, LocalModelWorker) and worker.exited:
            await self.manager.mark_worker_exited(instance)

    @asynccontextmanager
    async def _execution(self, request: MatchRequest, ctx: CallContext | None = None, *, stream=False):
        for attempt in range(2):
            lease = None
            try:
                with self.performance.waiting():
                    instance, lease, adapter, _ = await self.acquire(request)
                    if stream:
                        queue_ms = await self.concurrency.acquire(instance.instance_id, instance.definition.capabilities.concurrency.max_streams)
                    else:
                        queue_ms = await self._enter(instance, ctx)
                try:
                    # An earlier caller can stop this worker while our lease is queued.
                    if instance.state not in (InstanceState.READY, InstanceState.BUSY, InstanceState.RETIRING):
                        if attempt == 0:
                            continue
                        raise GatewayError(GatewayErrorCode.WORKER_EXITED, stage="lifecycle",
                                           message="Model instance exited before execution", fatal_scope="instance")
                    yield instance, adapter, queue_ms
                    return
                finally:
                    self._exit(instance)
            finally:
                if lease is not None:
                    await self.release(instance, lease)

    async def transcribe(
        self, ctx: CallContext, *, audio: bytes, language: str | None, request: MatchRequest | None = None
    ) -> AsrObservation:
        match_request = request or MatchRequest(operation=Operation.TRANSCRIBE, source_language=language)
        async with self._execution(match_request, ctx) as (instance, adapter, queued):
            if isinstance(adapter, CloudAsrAdapter):
                return await adapter.transcribe(instance, ctx, audio=audio, language=language,
                    observe=self.performance.cloud_observer(queued))
            with self.performance.executing(instance.definition.model_id, queued):
                return await adapter.transcribe(instance, ctx, audio=audio, language=language)  # type: ignore[attr-defined]

    @asynccontextmanager
    async def vision(self, model_id: str, *, realtime: bool = False, concurrency: int = 1):
        request = MatchRequest(operation=Operation.VISION, model_id=model_id)
        ctx = CallContext(Operation.VISION, model_id, task_mode="realtime" if realtime else "offline",
                          max_concurrency=concurrency)
        async with self._execution(request, ctx) as (instance, _, queued):
            with self.performance.executing(model_id, queued):
                yield instance.handle

    @asynccontextmanager
    async def cloud_asr_session(self, request: MatchRequest, options: dict[str, str], *, observe=None):
        async with self._execution(request, stream=True) as (instance, adapter, queued):
            if not isinstance(adapter, CloudAsrAdapter):
                raise GatewayError(GatewayErrorCode.NOT_SUPPORTED, stage="asr", message="Cloud ASR adapter required")
            if observe is not None:
                observe(self.performance.cloud_observer(queued))
            yield adapter.selection(options, request.source_language or "auto")

    @staticmethod
    def _metric_model(instance, ctx):
        if instance.configuration.is_cloud:
            return ctx.provider_options.get("model") or instance.definition.model_id
        return instance.definition.model_id

    async def translate(
        self, ctx: CallContext, *, text: str, source: str, target: str, request: MatchRequest | None = None
    ) -> TranslationResult:
        match_request = request or MatchRequest(
            operation=Operation.TRANSLATE, source_language=source, target_language=target
        )
        provisional = ctx.source_is_provisional or match_request.source_is_provisional
        match_request = replace(match_request, source_is_provisional=provisional)
        ctx = replace(ctx, source_is_provisional=provisional)
        async with self._execution(match_request, ctx) as (instance, adapter, queued):
            with self.performance.executing(self._metric_model(instance, ctx), queued):
                return await adapter.translate(instance, ctx, text=text, source=source, target=target)  # type: ignore[attr-defined]

    async def synthesize(
        self, ctx: CallContext, *, synthesis: SynthesisRequest | None = None,
        text: str | None = None, voice: str | None = None, request: MatchRequest | None = None
    ) -> SynthesisResult:
        synthesis = synthesis or SynthesisRequest(text=text or "", language=request.target_language if request and request.target_language else "auto",
            conditioning=PresetVoice(kind="preset", voiceId=voice) if voice else {"kind": "engine-default"})
        match_request = request or MatchRequest(operation=Operation.SYNTHESIZE)
        if synthesis.language != "auto":
            match_request = replace(match_request, target_language=synthesis.language)
        capabilities = self.match(match_request).entry.definition.capabilities
        voice_id = synthesis.conditioning.voice_id if isinstance(synthesis.conditioning, PresetVoice) else capabilities.voices.default_voice if synthesis.conditioning.kind == "engine-default" else None
        if voice_id and capabilities.voices.preset_voices:
            voice = next((voice for voice in capabilities.voices.preset_voices if voice.id == voice_id), None)
            if voice is None:
                raise GatewayError(GatewayErrorCode.CAPABILITY_MISMATCH, stage="tts", message="Voice does not belong to this model", provider_code="VOICE_UNVERIFIED")
            if synthesis.language != "auto" and voice.languages and not any(tts_language_matches(language, synthesis.language) for language in voice.languages):
                raise GatewayError(GatewayErrorCode.CAPABILITY_MISMATCH, stage="tts", message=f"Voice {voice_id} does not support {synthesis.language}", provider_code="VOICE_LANGUAGE_UNSUPPORTED")
        if isinstance(synthesis.conditioning, ReferenceVoice) and capabilities.voices.supports_cloning is not True:
            raise GatewayError(GatewayErrorCode.CAPABILITY_MISMATCH, stage="tts", message="Voice cloning is unsupported")
        if isinstance(synthesis.conditioning, DesignVoice) and capabilities.voices.supports_voice_design is not True:
            raise GatewayError(GatewayErrorCode.CAPABILITY_MISMATCH, stage="tts", message="Voice design is unsupported")
        synthesis = hydrate_reference(synthesis)
        async with self._execution(match_request, ctx) as (instance, adapter, queued):
            with self.performance.executing(self._metric_model(instance, ctx), queued):
                return await adapter.synthesize(instance, ctx, synthesis=synthesis)  # type: ignore[attr-defined]

    async def tts_voices(self, ctx: CallContext, request: MatchRequest) -> list[VoiceDescriptor]:
        declared = self.match(request).entry.definition.capabilities.voices.preset_voices
        if declared:
            return [voice.model_copy(deep=True) for voice in declared]
        instance, lease, adapter, _ = await self.acquire(request)
        try:
            await self._enter(instance, ctx)
            try:
                if not isinstance(adapter, VoiceInventoryOperation):
                    raise GatewayError(GatewayErrorCode.CAPABILITY_MISMATCH, stage="tts", message="Voice inspection is unavailable")
                inventory = await adapter.tts_voices(instance, ctx)
                return [VoiceDescriptor(id=item, name=item) if isinstance(item, str)
                        else item if isinstance(item, VoiceDescriptor) else VoiceDescriptor.model_validate(item)
                        for item in inventory]
            finally:
                self._exit(instance)
        finally:
            await self.release(instance, lease)

    @asynccontextmanager
    async def s2s_session(self, ctx: CallContext, *, request: MatchRequest, config: dict):
        async with self._execution(request, stream=True) as (instance, adapter, queued):
            finish = self.performance.begin_call(instance.definition.model_id, queued)
            try:
                session = await adapter.open(instance, ctx, config=config)
                try:
                    if hasattr(session, "finish_measurement"):
                        session.finish_measurement = finish
                    yield session
                finally:
                    finish()
                    await session.close()
            finally:
                finish()

    async def llm_endpoint(self, ctx: CallContext, *, model_id: str) -> dict[str, Any]:
        request = MatchRequest(operation=Operation.GENERATE, model_id=model_id)
        instance, lease, adapter, _ = await self.acquire(request)
        try:
            return await adapter.llm_endpoint(instance, ctx)  # type: ignore[attr-defined]
        finally:
            await self.release(instance, lease)

    async def shutdown(self) -> None:
        await self.manager.shutdown()


# ---------------------------------------------------------------------------
# Loader: bridges the lifecycle manager to the worker
# ---------------------------------------------------------------------------


class _WorkerLoader:
    """InstanceLoader implementation.

    Local instances start (or reuse) the persistent local_call worker and record
    its measured RSS; cloud instances connect lazily and reserve nothing.
    """

    def __init__(self, gateway: ModelGateway) -> None:
        self._gateway = gateway

    async def load(self, instance: ModelInstance):
        from .lifecycle import LoadResult

        if instance.configuration.is_cloud:
            return LoadResult(handle=None, measured_memory_mb=None)
        if instance.definition.supports(Operation.VISION):
            adapter = self._gateway.adapters.require(Operation.VISION, instance.definition.capabilities.adapter_id)
            return LoadResult(handle=await adapter.load(instance.definition.model_id))
        worker = self._gateway._worker_factory()
        instance.handle = worker
        try:
            await worker.start(on_exit=lambda: self._gateway.manager.mark_worker_exited(instance))
            if instance.definition.supports(Operation.TRANSCRIBE):
                adapter = self._gateway.adapters.require(
                    Operation.TRANSCRIBE, instance.definition.capabilities.adapter_id
                )
                if isinstance(adapter, LocalWorkerAdapter):
                    ctx = CallContext(operation=Operation.TRANSCRIBE, task_id=instance.instance_id, deadline=time.monotonic() + 180)
                    await adapter.transcribe(instance, ctx, audio=bytes(32_000), language=None)
            elif instance.definition.supports(Operation.TRANSLATE):
                adapter = self._gateway.adapters.require(Operation.TRANSLATE, instance.definition.capabilities.adapter_id)
                if isinstance(adapter, LocalWorkerAdapter):
                    languages = instance.definition.capabilities.languages
                    source = "en" if "en" in languages.input else min(languages.input, default="en")
                    targets = [language for language in languages.text_output if language != source]
                    target = "zh" if "zh" in targets else min(targets, default="zh")
                    ctx = CallContext(Operation.TRANSLATE, instance.instance_id)
                    result = await adapter.translate(
                        instance, ctx, text="Hello.", source=source, target=target, warmup=True,
                    )
                    if not result.text.strip():
                        raise GatewayError(
                            GatewayErrorCode.LOAD_FAILED, stage="mt", fatal_scope="instance",
                            message="translation warmup returned empty text",
                        )
            elif instance.definition.supports(Operation.SYNTHESIZE):
                adapter = self._gateway.adapters.require(Operation.SYNTHESIZE, instance.definition.capabilities.adapter_id)
                if isinstance(adapter, LocalWorkerAdapter):
                    ctx = CallContext(Operation.SYNTHESIZE, instance.instance_id, deadline=time.monotonic() + 180)
                    await adapter.tts_voices(instance, ctx)
            if not worker.running:
                raise GatewayError(GatewayErrorCode.WORKER_EXITED, stage="load", message="local worker exited")
        except BaseException as error:
            await worker.close()
            if isinstance(error, GatewayError):
                write_debug("backend", "gateway.load.failed", {
                    "model": instance.definition.model_id, **error.to_payload(),
                })
                if error.code == GatewayErrorCode.PROVIDER_ERROR:
                    raise GatewayError(
                        GatewayErrorCode.LOAD_FAILED, stage=error.stage, message=error.raw_message,
                        fatal_scope="instance", correlation_id=error.correlation_id, provider_code=error.provider_code,
                    ) from error
            raise
        memory = worker.resident_memory_mb() if instance.configuration.device in (None, "cpu") else None
        return LoadResult(handle=worker, measured_memory_mb=memory)

    async def unload(self, instance: ModelInstance) -> None:
        if instance.configuration.is_cloud:
            return
        worker = instance.handle
        if isinstance(worker, LocalModelWorker):
            await worker.close()
        elif instance.definition.supports(Operation.VISION) and worker is not None:
            await worker.release()


# ---------------------------------------------------------------------------
# Matching helpers
# ---------------------------------------------------------------------------


def _check_match(
    capabilities: ModelCapabilities, profile: OperationProfile, adapter: Adapter, request: MatchRequest
) -> str | None:
    """Return a human-readable reason the candidate fails, or None if it matches."""

    if not any(kind in adapter.kinds for kind in capabilities.kinds):
        return "adapter does not serve this model kind"

    languages = capabilities.languages
    if request.source_language == "auto" and not languages.auto_detection:
        return "automatic source language detection not supported"
    if request.source_language and request.source_language != "auto":
        if languages.input and request.source_language not in languages.input:
            return f"source language {request.source_language} not supported"
    if request.target_language:
        if languages.text_output and request.target_language not in languages.text_output:
            return f"target language {request.target_language} not supported"
        if languages.explicit_pairs and request.source_language and request.source_language != request.target_language:
            if not any(target == request.target_language and request.source_language in (source, "auto")
                       for source, target in languages.explicit_pairs):
                return "language pair not supported"

    if request.require_streaming_input is True and profile.streaming_input != "true":
        return "streaming input required but not confirmed"
    if request.require_streaming_output is True and profile.streaming_output != "true":
        return "streaming output required but not confirmed"
    if request.require_cancellation and profile.cancellation not in ("cooperative", "close_session"):
        return "cooperative cancellation required but unavailable"
    if request.require_timestamps is True and profile.timestamps == "none":
        return "timestamps required but unavailable"

    if request.source_is_provisional and (
        not capabilities.translation_policy.allow_preview
        or capabilities.translation_policy.min_source_state == "committed"
    ):
        return "translation requires committed source text"

    if not request.accept_preview and capabilities.translation_policy.allow_preview:
        # A committed-only caller must not be routed to a preview-capable path
        # unless the policy already forces committed sources.
        if capabilities.translation_policy.min_source_state != "committed":
            return "committed-only requested but model previews partial sources"

    for output in request.required_outputs:
        if output == "speech" and (
            not languages.speech_output_available
            or request.target_language and languages.speech_output
            and not any(tts_language_matches(language, request.target_language) for language in languages.speech_output)
        ):
            return "speech output required but unavailable"
        if output == "source_text" and profile.source_transcript == "unavailable":
            return "source transcript required but unavailable"
    return None


def _unmet_optional(profile: OperationProfile, request: MatchRequest) -> list[str]:
    unmet: list[str] = []
    for output in request.optional_outputs:
        if output == "speech" and profile.audio_output == "none":
            unmet.append("speech")
        if output == "word_timestamps" and profile.timestamps != "word":
            unmet.append("word_timestamps")
    return unmet
