"""Default gateway construction for the FastAPI backend.

Builds a ModelGateway whose registry reflects what is actually installed under
the model directory (a model that is not on disk is registered disabled, never
advertised as ready — doc 08 §1: installed / runtime-compatible / loaded /
inferable are four different states). Device budgets come from the existing
compute probe; the CPU is intentionally left uncapped here, matching the current
placement policy that only discrete GPU memory is budgeted.

Provider credentials are supplied per private session, never in the catalog.
"""

from __future__ import annotations

import os
from dataclasses import replace
from pathlib import Path
from typing import Callable

from ...compute import ComputeDevice, ComputeOptions, choose_devices, model_memory_mb, probe_devices
from ...resources import RESOURCE_BY_ID
from ...recognition.aliyun import QWEN_REALTIME_LANGUAGES, STREAMING_ASR_LANGUAGES
from ...recognition.crisp_asr import crisp_acceleration_library, cuda_device_count
from ...recognition.deepseek import DEEPSEEK_LANGUAGES
from ...recognition.minimax import MINIMAX_LANGUAGES
from ...translation.google_translate import DEFAULT_GOOGLE_TRANSLATE_ENDPOINT
from ...translation.index_translate import PUBLIC_ENDPOINT
from ...translation.llama_server import resolve_llama_dir
from ...translation.mymemory import DEFAULT_MYMEMORY_ENDPOINT
from ...translation.network import DEFAULT_MICROSOFT_ENDPOINT
from .adapters import (
    MIMO_TTS_ENDPOINT, MIMO_TTS_MODEL, MIMO_VOICE_DESCRIPTORS, AdapterRegistry, GoogleMtAdapter, IndexPublicMtAdapter,
    CloudAsrAdapter, CustomMtAdapter, LocalWorkerAdapter, MicrosoftMtAdapter, MiMoTtsAdapter, MyMemoryMtAdapter,
)
from .capabilities import ConcurrencyCapabilities, ContextCapabilities, LanguageCapabilities, ModelCapabilities, ModelKind, Operation, OperationProfile, TranslationPolicy, VoiceCapabilities
from .definitions import InstanceState, ModelDefinition, ProviderConfiguration
from .gateway import ModelGateway, ModelRegistry, RegistryEntry
from .languages import (
    asr_definition,
    cloud_configuration,
    committed_mt_definition,
    local_configuration,
    local_llm_definition,
    local_mt_definition,
    local_tts_definition,
    mymemory_definition,
)
from .resources import ResourceAdmission
from .worker import LocalModelWorker
from .tts_relay import TtsProviderRelayAdapter, TTS_PROVIDER_RELAY_MODEL

#: Reserved VRAM head-room kept free for workspace/KV (doc 08 §8).
DEFAULT_VRAM_RESERVE_MB = 1024.0

BUNDLED_ASR_ID = "sensevoice-small-crisp-q8-0"
LOCAL_LLM_MODEL_PREFIX = "llm:"
LOCAL_LLM_CONTEXT_SIZE = 32768


def _model_dir() -> Path | None:
    raw = os.environ.get("NOLA_TRANSLATOR_MODEL_DIR")
    return Path(raw) if raw else None


def register_device_budgets(admission: ResourceAdmission) -> list[ComputeDevice]:
    devices, _, _ = probe_devices(resolve_llama_dir())
    for device in devices:
        if device.id != "cpu" and not device.integrated and device.totalMemoryMb > 0:
            admission.register_device(
                device.id, total_mb=min(device.totalMemoryMb, device.freeMemoryMb),
                reserve_mb=DEFAULT_VRAM_RESERVE_MB,
            )
    return devices


def _local_placement(entry: RegistryEntry, devices: list[ComputeDevice], overrides: dict | None = None) -> ProviderConfiguration:
    configuration = entry.configuration
    if configuration.is_cloud or configuration.device != "auto" or configuration.kind == ModelKind.VISION:
        return configuration
    model_compute = configuration.compute_options.get("compute", {})
    compute = {**model_compute, **(overrides or {})}
    for key in ("recognitionEngine", "translationEngine"):
        if key in model_compute:
            compute[key] = model_compute[key]
    # Unrelated loader preferences must not change the resident model's identity.
    limits = compute.pop("translationLimits", {})
    engine = configuration.runtime
    if configuration.kind == ModelKind.MT or (configuration.kind == ModelKind.ASR and engine == "llama"):
        if engine in limits:
            compute["translationLimits"] = {engine: limits[engine]}
            if limits[engine].get("contextSize"):
                compute["contextSize"] = limits[engine]["contextSize"]
    options = ComputeOptions.model_validate(compute)
    resource = RESOURCE_BY_ID.get(configuration.resource_id)
    adapter = resource.provider if resource else configuration.compute_options.get("model_adapter")
    if adapter is None:
        return configuration
    estimate = entry.definition.estimated_memory_mb
    kind = configuration.kind
    device_field = "recognitionDevice" if kind in (ModelKind.ASR, ModelKind.TTS) else "translationDevice"
    if adapter in ("whisper-onnx", "moss-asr-onnx", "haas-onnx", "moss-tts-onnx"):
        selected = "cpu"
    elif adapter in ("kokoro-onnx", "piper-onnx"):
        # ONNX Runtime can expose accelerators independently of the PyTorch device probe.
        selected = "cpu" if options.recognitionDevice == "cpu" else "auto"
    elif adapter in ("onnx-causal", "onnx-seq2seq"):
        selected = "cpu" if options.translationDevice == "cpu" else "auto"
    elif not devices:
        selected = "cpu"
    elif adapter in ("crisp-asr", "crisp-tts", "crisp-mt"):
        selected = "cpu"
        accelerator = crisp_acceleration_library()
        cuda = [device for device in devices if device.backend == "cuda" and device.totalMemoryMb > 0]
        if accelerator and os.name != "nt" and compute.get(device_field) != "cpu":
            # CrispASR selects the native device independently of PyTorch and llama.cpp.
            selected = "auto"
        elif accelerator and accelerator[0] == "cuda" and len(cuda) == 1 and cuda_device_count() == 1:
            candidates = [device for device in devices if device.id == "cpu"] + cuda
            if adapter == "crisp-mt":
                _, translation, _ = choose_devices(
                    candidates, options, 0, estimate, "crisp-mt-cuda"
                )
                selected = translation.id
            else:
                recognition, _, _ = choose_devices(
                    candidates, options, estimate, 0, None, "crisp-cuda"
                )
                selected = recognition.id
    elif kind in (ModelKind.ASR, ModelKind.TTS):
        recognition, _, _ = choose_devices(devices, options, estimate, 0, None, adapter)
        selected = recognition.id
    else:
        _, translation, _ = choose_devices(devices, options, 0, estimate, adapter)
        selected = translation.id
    compute[device_field] = selected
    if kind in (ModelKind.MT, ModelKind.LLM):
        compute["recognitionDevice"] = "cpu"
    return replace(
        configuration, device=selected,
        compute_options={
            **configuration.compute_options,
            "compute": compute,
        },
    )


def _estimate_memory_mb(model_dir: Path, model_id: str, adapter: str, compute: dict | None = None) -> float:
    try:
        return float(model_memory_mb(model_dir / model_id, adapter, ComputeOptions.model_validate(compute or {})))
    except Exception:
        return 512.0


def build_default_gateway(*, model_dir: Path | None = None, worker_factory: Callable[[], LocalModelWorker] | None = None) -> ModelGateway:
    """Assemble the backend's gateway: admission + registry + adapters.

    The returned gateway is owned by BackendContext for the process lifetime and
    shut down during lifespan teardown.
    """

    root = model_dir or _model_dir()
    admission = ResourceAdmission()
    devices = register_device_budgets(admission)

    registry = ModelRegistry()

    register_local_asr(registry, root)

    registry.register(
        mymemory_definition(),
        cloud_configuration("mymemory", ModelKind.MT, endpoint=DEFAULT_MYMEMORY_ENDPOINT),
    )
    for provider, endpoint in (
        ("google", DEFAULT_GOOGLE_TRANSLATE_ENDPOINT),
        ("microsoft", DEFAULT_MICROSOFT_ENDPOINT),
    ):
        registry.register(
            committed_mt_definition(provider, adapter_id=provider, auto_detection=True),
            cloud_configuration(provider, ModelKind.MT, endpoint=endpoint),
        )
    if root is not None:
        register_local_mt(registry, root)
        register_local_tts(registry, root)
        register_local_llm(registry, root)
        register_custom_models(registry, root)

    index_definition = committed_mt_definition("index-translate", adapter_id="index-translate", auto_detection=True)
    index_definition.capabilities.translation_policy = TranslationPolicy(min_source_state="stable", allow_preview=True)
    index_profile = index_definition.capabilities.operation_profiles[Operation.TRANSLATE]
    index_profile.finality = "revisable"
    index_profile.incremental_translation = "snapshot_retranslate"
    index_profile.source_revision_support = "replace_snapshot"
    registry.register(
        index_definition,
        cloud_configuration("index-translate", ModelKind.MT, endpoint=PUBLIC_ENDPOINT),
    )
    mimo_capabilities = ModelCapabilities(
        model_id=MIMO_TTS_MODEL, adapter_id=MIMO_TTS_MODEL, kinds=[ModelKind.TTS], operations=[Operation.SYNTHESIZE],
        operation_profiles={Operation.SYNTHESIZE: OperationProfile(streaming_output="false", audio_output="utterance")},
        languages=LanguageCapabilities(input=["zh", "zh-Hant", "en"], speech_output=["zh", "zh-Hant", "en"], speech_output_available=True),
        voices=VoiceCapabilities(preset_voices=MIMO_VOICE_DESCRIPTORS, default_voice="mimo_default"),
    )
    registry.register(
        ModelDefinition(MIMO_TTS_MODEL, [ModelKind.TTS], mimo_capabilities),
        cloud_configuration(MIMO_TTS_MODEL, ModelKind.TTS, endpoint=MIMO_TTS_ENDPOINT, credential_ref="mimo-tts"),
    )
    for suffix, design in (("voicedesign", True), ("voiceclone", False)):
        model_id = f"{MIMO_TTS_MODEL}-{suffix}"
        capabilities = mimo_capabilities.model_copy(deep=True)
        capabilities.model_id = model_id
        capabilities.voices = VoiceCapabilities(supports_cloning=not design, supports_voice_design=design,
            supports_voice_conversion=False)
        registry.register(ModelDefinition(model_id, [ModelKind.TTS], capabilities),
            cloud_configuration(model_id, ModelKind.TTS, endpoint=MIMO_TTS_ENDPOINT, credential_ref="mimo-tts"))

    adapters = AdapterRegistry()
    relay_capabilities = ModelCapabilities(model_id=TTS_PROVIDER_RELAY_MODEL, adapter_id=TTS_PROVIDER_RELAY_MODEL,
        kinds=[ModelKind.TTS], operations=[Operation.SYNTHESIZE],
        operation_profiles={Operation.SYNTHESIZE: OperationProfile(streaming_output="false", audio_output="utterance")},
        languages=LanguageCapabilities(speech_output_available=True),
        voices=VoiceCapabilities(supports_cloning=True, supports_voice_design=True, supports_voice_conversion=False))
    registry.register(ModelDefinition(TTS_PROVIDER_RELAY_MODEL, [ModelKind.TTS], relay_capabilities),
        cloud_configuration(TTS_PROVIDER_RELAY_MODEL, ModelKind.TTS, endpoint=""))
    adapters.register(TtsProviderRelayAdapter())
    adapters.register(
        LocalWorkerAdapter(),
        [Operation.TRANSCRIBE, Operation.TRANSLATE, Operation.SYNTHESIZE, Operation.GENERATE],
    )
    for provider, languages in (
        ("aliyun", QWEN_REALTIME_LANGUAGES | STREAMING_ASR_LANGUAGES),
        ("minimax", MINIMAX_LANGUAGES),
        ("deepseek", DEEPSEEK_LANGUAGES),
    ):
        capabilities = ModelCapabilities(
            model_id=provider, adapter_id=provider, kinds=[ModelKind.ASR], operations=[Operation.TRANSCRIBE],
            languages=LanguageCapabilities(input=sorted(languages), auto_detection=True),
            operation_profiles={Operation.TRANSCRIBE: OperationProfile(
                streaming_input="true" if provider == "aliyun" else "false",
                partial_output="true" if provider == "aliyun" else "false",
                cancellation="close_session", source_transcript="required",
            )},
        )
        registry.register(ModelDefinition(provider, [ModelKind.ASR], capabilities),
                          cloud_configuration(provider, ModelKind.ASR, endpoint="", credential_ref=f"{provider}-asr"))
        adapters.register(CloudAsrAdapter(provider))
    adapters.register(GoogleMtAdapter())
    custom_definition = committed_mt_definition("custom-mt", adapter_id="custom-mt", auto_detection=True)
    custom_definition.capabilities.translation_policy = TranslationPolicy(min_source_state="stable", allow_preview=True)
    registry.register(custom_definition, cloud_configuration("custom-mt", ModelKind.MT, endpoint=""))
    adapters.register(CustomMtAdapter())
    adapters.register(IndexPublicMtAdapter())
    adapters.register(MiMoTtsAdapter())
    adapters.register(MicrosoftMtAdapter())
    adapters.register(MyMemoryMtAdapter())
    register_s2s(registry, adapters)

    gateway = ModelGateway(
        registry=registry,
        adapters=adapters,
        admission=admission,
        resolve_configuration=lambda entry: _local_placement(entry, devices, gateway.compute_options),
        worker_factory=worker_factory or (lambda: LocalModelWorker(model_dir=str(root) if root else None)),
    )
    return gateway


def register_local_asr(registry: ModelRegistry, root: Path | None = None, *, loaded: frozenset[str] = frozenset()) -> None:
    """Refresh installed built-in ASR entries without replacing unchanged registrations."""
    from ...models.catalog import QWEN3_ASR_0_6B_HF, QWEN3_ASR_1_7B_HF, SENSEVOICE_SMALL
    from ...models.asr_expansion_catalog import FUN_ASR_PYTORCH_SPECS
    from ...models.workspace_catalog import HAAS_CRISP, HAAS_ONNX, HAAS_TORCH, MOSS_ASR_CRISP, MOSS_ASR_ONNX, MOSS_ASR_PYTORCH
    from ...models.workspace_catalog import WHISPER_SPECS, WHISPER_PYTORCH_SPECS, WHISPER_ONNX_SPECS
    from ...models.crisp_catalog import CRISP_ASR_SPECS
    from ...models.manager import ModelManager
    from ...models.qwen_gguf_catalog import QWEN3_ASR_GGUF_SPECS
    from ...models.speech_vision_expansion_catalog import (
        VIBEVOICE_ASR_GGUF_SPECS,
        VIBEVOICE_ASR_PYTORCH,
    )
    from ...resources import RESOURCE_BY_ID

    root = root or _model_dir()
    manager = ModelManager(root) if root is not None else None
    for engine, specs in (
        ("crisp", CRISP_ASR_SPECS + WHISPER_SPECS + HAAS_CRISP + (MOSS_ASR_CRISP,)),
        ("onnx", (*WHISPER_ONNX_SPECS, *HAAS_ONNX, MOSS_ASR_ONNX)),
        ("pytorch", (*WHISPER_PYTORCH_SPECS, HAAS_TORCH, MOSS_ASR_PYTORCH, QWEN3_ASR_0_6B_HF, QWEN3_ASR_1_7B_HF, SENSEVOICE_SMALL, *FUN_ASR_PYTORCH_SPECS, VIBEVOICE_ASR_PYTORCH)),
        ("llama", (*QWEN3_ASR_GGUF_SPECS, *VIBEVOICE_ASR_GGUF_SPECS)),
    ):
        for spec in specs:
            model_id = spec.model_id
            if model_id in loaded:
                continue
            installed = manager is not None and manager.is_installed(spec)
            current = registry.get(model_id)
            if current is not None:
                if not installed:
                    registry.set_enabled(model_id, False)
                    continue
                if current.enabled:
                    continue
            elif not installed and model_id != BUNDLED_ASR_ID:
                continue

            resource = RESOURCE_BY_ID[model_id]
            family = next(
                name for name in ("sensevoice", "qwen3-asr", "fun-asr", "vibevoice", "mimo", "whisper", "haas-ja", "moss-transcribe-diarize")
                if model_id.startswith(name)
            )
            registry.register(
                asr_definition(
                    model_id,
                    languages=resource.languages,
                    family=family,
                    model_revision=spec.revision,
                    estimated_memory_mb=(
                        _estimate_memory_mb(root, spec.directory, resource.provider) if root and installed else 512.0
                    ),
                ),
                local_configuration(
                    model_id, ModelKind.ASR, runtime=engine,
                    compute_options={"compute": {"recognitionEngine": engine}},
                ),
                enabled=installed,
            )


def register_local_mt(registry: ModelRegistry, root: Path, *, loaded: frozenset[str] = frozenset()) -> None:
    from ...models.manager import ModelManager
    from ...models.qwen35_catalog import QWEN35_SPECS
    from ...models.workspace_catalog import TRANSLATEGEMMA_SPECS, TRANSLATEGEMMA_PYTORCH_SPECS, TRANSLATEGEMMA_ONNX_SPECS
    from ...models.hymt3_catalog import HYMT3_GGUF_SPECS, HYMT3_TRANSFORMERS_SPECS
    from ...models.hymt3_onnx_catalog import HYMT3_ONNX_SPECS
    from ...models.hymt2_official_catalog import HYMT2_ADDITIONAL_GGUF_SPECS, HYMT2_TRANSFORMERS_SPECS
    from ...models.mt_expansion_catalog import (
        HYMT2_COMMUNITY_GGUF_SPECS,
        HYMT3_COMMUNITY_GGUF_SPECS,
        INDEX_TRANSLATE_ADDITIONAL_GGUF_SPECS,
    )
    from ...models.index_omni_catalog import (
        INDEX_NAILONG_GGUF_SPECS,
        INDEX_NAILONG_PYTORCH_SPECS,
        INDEX_TRANSLATE_OMNI_GGUF_SPECS,
    )
    from ...resources import (
        HYMT2_1_8B_IQ2_M,
        HYMT2_1_8B_Q3_K_M,
        HYMT2_1_8B_Q4_K_M,
        HYMT2_7B_Q4_K_M,
        INDEX_TRANSLATE_SPECS,
        INDEX_TRANSLATE_TRANSFORMERS_SPECS,
        RESOURCE_BY_ID,
    )

    manager = ModelManager(root)
    for engine, specs in (
        ("llama", (
            HYMT2_1_8B_IQ2_M, HYMT2_1_8B_Q3_K_M, HYMT2_1_8B_Q4_K_M, HYMT2_7B_Q4_K_M,
            *HYMT2_ADDITIONAL_GGUF_SPECS, *HYMT2_COMMUNITY_GGUF_SPECS,
            *HYMT3_GGUF_SPECS, *HYMT3_COMMUNITY_GGUF_SPECS, *TRANSLATEGEMMA_SPECS,
            *INDEX_TRANSLATE_SPECS, *INDEX_TRANSLATE_ADDITIONAL_GGUF_SPECS,
            *INDEX_TRANSLATE_OMNI_GGUF_SPECS, *INDEX_NAILONG_GGUF_SPECS, *QWEN35_SPECS,
        )),
        ("pytorch", (
            *HYMT2_TRANSFORMERS_SPECS, *HYMT3_TRANSFORMERS_SPECS, *TRANSLATEGEMMA_PYTORCH_SPECS,
            *INDEX_TRANSLATE_TRANSFORMERS_SPECS, *INDEX_NAILONG_PYTORCH_SPECS,
        )),
        ("onnx", HYMT3_ONNX_SPECS + TRANSLATEGEMMA_ONNX_SPECS),
    ):
        for spec in specs:
            if spec.model_id in loaded:
                continue
            installed = manager.is_installed(spec)
            existing = registry.get(spec.model_id)
            if existing is not None:
                registry.set_enabled(spec.model_id, installed)
                continue
            if not installed:
                continue
            resource = RESOURCE_BY_ID[spec.model_id]
            contextual = spec in QWEN35_SPECS
            compute = {"translationEngine": engine}
            definition = local_mt_definition(
                spec.model_id,
                languages=resource.languages,
                family="qwen3.5" if contextual else resource.provider,
                contextual=contextual,
                model_revision=spec.revision,
                estimated_memory_mb=_estimate_memory_mb(
                    root, spec.directory, "llama.cpp" if engine == "llama" else resource.provider, compute,
                ),
            )
            definition.capabilities.languages.auto_detection = True
            registry.register(
                definition,
                local_configuration(
                    spec.model_id, ModelKind.MT, runtime=engine,
                    compute_options={"compute": compute},
                ),
            )


def register_local_tts(registry: ModelRegistry, root: Path, *, loaded: frozenset[str] = frozenset()) -> None:
    from ...models.manager import ModelManager
    from ...models.speech_vision_expansion_catalog import PIPER_MULTILINGUAL_ONNX_SPECS
    from ...optional_components import component_ready, tts_components
    from ...models.workspace_catalog import MOSS_TTS
    from ...resources import ADDITIONAL_TTS_SPECS, KOKORO_SPECS, PIPER_ONNX_SPECS, QWEN3_TTS_SPECS, RESOURCE_BY_ID

    manager = ModelManager(root)
    for spec in (*QWEN3_TTS_SPECS, *ADDITIONAL_TTS_SPECS, *PIPER_ONNX_SPECS, *PIPER_MULTILINGUAL_ONNX_SPECS, *KOKORO_SPECS, MOSS_TTS):
        if spec.model_id in loaded:
            continue
        resource = RESOURCE_BY_ID[spec.model_id]
        installed = manager.is_installed(spec) and all(
            component_ready(root, component) for component in tts_components(spec.model_id, resource.provider)
        )
        existing = registry.get(spec.model_id)
        if existing is not None:
            registry.set_enabled(spec.model_id, installed)
            continue
        if not installed:
            continue
        # Kokoro's pinned PyTorch and ONNX snapshots provide English voices only.
        languages = ("en",) if "kokoro" in spec.model_id else resource.languages
        registry.register(
            local_tts_definition(
                spec.model_id,
                languages=languages,
                model_revision=spec.revision,
                estimated_memory_mb=_estimate_memory_mb(root, spec.directory, resource.provider),
            ),
            local_configuration(spec.model_id, ModelKind.TTS, runtime=resource.provider),
        )


def register_local_llm(registry: ModelRegistry, root: Path, *, loaded: frozenset[str] = frozenset()) -> None:
    from ...models.manager import ModelManager
    from ...models.qwen35_catalog import QWEN35_SPECS

    manager = ModelManager(root)
    for spec in QWEN35_SPECS:
        model_id = LOCAL_LLM_MODEL_PREFIX + spec.model_id
        if model_id in loaded:
            continue
        installed = manager.is_installed(spec)
        if registry.get(model_id) is not None:
            registry.set_enabled(model_id, installed)
        elif installed:
            registry.register(
                local_llm_definition(
                    model_id, model_revision=spec.revision,
                    estimated_memory_mb=_estimate_memory_mb(
                        root, spec.directory, "llama.cpp", {"contextSize": LOCAL_LLM_CONTEXT_SIZE},
                    ),
                ),
                local_configuration(
                    model_id, ModelKind.LLM, resource_id=spec.model_id, runtime="llama",
                    compute_options={"compute": {"translationEngine": "llama", "contextSize": LOCAL_LLM_CONTEXT_SIZE}},
                ),
            )


def register_custom_models(registry: ModelRegistry, root: Path, *, loaded: frozenset[str] = frozenset()) -> None:
    from ...models.manager import ModelManager
    from ...models.registry import CustomModelRegistry, RegistryError
    from ...optional_components import component_ready, tts_components

    manager = ModelManager(root)
    installed = set(loaded)
    try:
        custom_models = CustomModelRegistry(root).all()
    except RegistryError:
        custom_models = ()
    for entry in custom_models:
        if entry.resource_id in loaded:
            continue
        spec = entry.spec()
        config = entry.configuration
        if not manager.is_installed(spec) or config is None and entry.slot != "synthesis":
            continue
        if entry.slot == "synthesis" and not all(
            component_ready(root, component) for component in tts_components(entry.resource_id, entry.adapter_id)
        ):
            continue
        binding = {"recognition": ModelKind.ASR, "translation": ModelKind.MT, "synthesis": ModelKind.TTS}[entry.slot]
        options: dict[str, object] = {"model_adapter": entry.adapter_id, "revision": entry.revision}
        if config is not None:
            options["model_configuration"] = config.model_dump(mode="json")
            options["compute"] = {"recognitionEngine" if binding == ModelKind.ASR else "translationEngine": config.engine}
        runtime = entry.adapter_id if binding == ModelKind.TTS else config.engine
        connection = local_configuration(entry.resource_id, binding, runtime=runtime, compute_options=options)
        existing = registry.get(entry.resource_id)
        installed.add(entry.resource_id)
        if existing is not None and existing.configuration == connection:
            registry.set_enabled(entry.resource_id, True)
            continue
        estimate = _estimate_memory_mb(root, spec.directory, entry.adapter_id)
        metadata = {"model_revision": entry.revision, "estimated_memory_mb": estimate}
        if binding == ModelKind.ASR:
            definition = asr_definition(entry.resource_id, languages=tuple(config.languages), family=entry.adapter_id, **metadata)
            definition.capabilities.languages.auto_detection = config.supportsAutoDetection
        elif binding == ModelKind.MT:
            definition = local_mt_definition(entry.resource_id, family=entry.adapter_id, **metadata)
            definition.capabilities.languages = LanguageCapabilities(
                input=config.sourceLanguages, text_output=config.targetLanguages,
                auto_detection=config.supportsAutoDetection and "auto" in config.sourceLanguages,
                explicit_pairs=[(pair.source, pair.target) for pair in config.translationPairs or []],
            )
        else:
            definition = local_tts_definition(entry.resource_id, languages=entry.languages, **metadata)
        registry.register(definition, connection)
    for entry in registry.entries():
        if "model_adapter" in entry.configuration.compute_options and entry.definition.model_id not in installed:
            registry.set_enabled(entry.definition.model_id, False)


def refresh_local_models(gateway: ModelGateway) -> None:
    registry = gateway.registry
    loaded = frozenset(
        item.definition.model_id for item in gateway.manager.instances()
        if item.state in (InstanceState.READY, InstanceState.BUSY) and not item.configuration.is_cloud
    )
    root = _model_dir()
    register_local_asr(registry, root, loaded=loaded)
    if root is not None:
        register_local_mt(registry, root, loaded=loaded)
        register_local_tts(registry, root, loaded=loaded)
        register_local_llm(registry, root, loaded=loaded)
        register_custom_models(registry, root, loaded=loaded)


def register_s2s(registry: ModelRegistry, adapters: AdapterRegistry) -> None:
    from ..s2s_provider import ALIYUN_LANGUAGES, AUDIO_LANGUAGES, LANGUAGE_ALIASES, MODELS, QwenS2SAdapter

    from ..live_translation import LiveTranslationAdapter, PROVIDERS, SERVICES, TARGETS

    live = LiveTranslationAdapter()
    adapters.register(live)
    for model, targets in TARGETS.items():
        service = SERVICES.get(model)
        provider = PROVIDERS[model]
        credential = f"cloud-model:S2S-{provider}-s2s" if service else f"live-s2s:{provider}"
        capabilities = ModelCapabilities(
            model_id=model, adapter_id=live.adapter_id, kinds=[ModelKind.S2S],
            operations=[Operation.S2S_SESSION],
            operation_profiles={Operation.S2S_SESSION: OperationProfile(
                streaming_input="true", streaming_output="true", partial_output="true",
                cancellation="close_session", audio_output="chunks", source_transcript="required",
            )},
            languages=LanguageCapabilities(
                input=service.SOURCES if service else ["auto"], text_output=targets, speech_output=targets,
                speech_output_available=True, auto_detection=True,
                explicit_pairs=[(source, target) for source in service.SOURCES for target in targets
                                if service.supports(source, target)] if service else [],
            ),
            context=ContextCapabilities(mode="session_context"),
            concurrency=ConcurrencyCapabilities(max_active_requests=2, max_streams=2),
        )
        registry.register(
            ModelDefinition(model, [ModelKind.S2S], capabilities, family="livetranslate"),
            cloud_configuration(model, ModelKind.S2S, endpoint="", credential_ref=credential),
        )

    adapter = QwenS2SAdapter()
    adapters.register(adapter)
    for index, model in enumerate(MODELS):
        capabilities = ModelCapabilities(
            model_id=model, adapter_id=adapter.adapter_id, kinds=[ModelKind.S2S],
            operations=[Operation.S2S_SESSION],
            operation_profiles={Operation.S2S_SESSION: OperationProfile(
                streaming_input="true", streaming_output="true", partial_output="true",
                cancellation="close_session", audio_output="chunks",
                source_transcript="required" if index == 0 else "optional",
                speaker_support="provider_ids" if index == 0 else "none",
            )},
            languages=LanguageCapabilities(
                input=["auto"] if index == 0 else sorted(set(ALIYUN_LANGUAGES) | LANGUAGE_ALIASES.keys()),
                text_output=sorted(set(ALIYUN_LANGUAGES) | LANGUAGE_ALIASES.keys()),
                speech_output=sorted(AUDIO_LANGUAGES | LANGUAGE_ALIASES.keys()),
                speech_output_available=True, auto_detection=True,
            ),
            context=ContextCapabilities(mode="session_context"),
            concurrency=ConcurrencyCapabilities(max_active_requests=2, max_streams=2),
        )
        registry.register(
            ModelDefinition(model, [ModelKind.S2S], capabilities, family="livetranslate"),
            cloud_configuration(model, ModelKind.S2S, endpoint="https://maas.aliyuncs.com", credential_ref="aliyun-asr"),
        )
