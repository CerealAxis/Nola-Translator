import json

import httpx
import pytest

from nola_translator_engine.backend.gateway import CallContext, GatewayError, GatewayErrorCode, MatchRequest, Operation
from nola_translator_engine.backend.gateway import bootstrap
from nola_translator_engine.backend.gateway.lifecycle import LoadResult
from nola_translator_engine.compute import ComputeDevice
from nola_translator_engine.models.manager import ModelManager
from nola_translator_engine.models.hymt2_official_catalog import HYMT2_TRANSFORMERS_SPECS
from nola_translator_engine.models.mt_expansion_catalog import (
    HYMT2_COMMUNITY_GGUF_SPECS,
    HYMT3_COMMUNITY_GGUF_SPECS,
    INDEX_TRANSLATE_ADDITIONAL_GGUF_SPECS,
)
from nola_translator_engine.resources import HYMT2_1_8B_Q4_K_M, QWEN35_SPECS
from nola_translator_engine.translation.google_translate import GoogleTranslateProvider
from nola_translator_engine.translation.mymemory import MyMemoryTranslationProvider
from nola_translator_engine.translation.network import (
    AzureOpenAITranslationProvider, GeminiTranslationProvider, LocalQwenTranslationProvider, MicrosoftTranslatorProvider,
)


@pytest.fixture
def gateway(tmp_path, monkeypatch):
    monkeypatch.setattr(bootstrap, "register_device_budgets", lambda _: [])
    return bootstrap.build_default_gateway(model_dir=tmp_path)


def request(model, *, source="en", provisional=False):
    return MatchRequest(
        Operation.TRANSLATE, source_language=source, target_language="zh", model_id=model,
        source_is_provisional=provisional,
    )


@pytest.mark.parametrize("protocol, provider", [
    ("google-native", GeminiTranslationProvider), ("azure-openai", AzureOpenAITranslationProvider),
])
async def test_native_chat_profiles_translate_through_the_gateway(gateway, monkeypatch, protocol, provider):
    def handle(message):
        body = json.loads(message.content)
        if protocol == "google-native":
            assert message.url.path == "/v1beta/models/test-model:generateContent"
            assert message.headers["x-goog-api-key"] == "test-key"
            assert body["contents"][0]["parts"] == [{"text": "Hello."}]
            assert body["systemInstruction"]["parts"][0]["text"]
            return httpx.Response(200, json={"candidates": [{"finishReason": "STOP", "content": {
                "parts": [{"text": "reasoning", "thought": True}, {"text": "你好。"}],
            }}]})
        assert message.url.path == "/openai/deployments/test-model/chat/completions"
        assert message.url.params["api-version"] == "2024-10-21"
        assert message.headers["api-key"] == "test-key"
        assert body["messages"][-1]["content"] == "Hello."
        return httpx.Response(200, json={"choices": [{"finish_reason": "stop", "message": {"content": "你好。"}}]})

    def client(instance):
        instance._http = httpx.AsyncClient(transport=httpx.MockTransport(handle))
        return instance._http

    monkeypatch.setattr(provider, "_client", client)
    ctx = CallContext(Operation.TRANSLATE, "native-chat", provider_options={
        "endpoint": "https://translation.example.test", "model": "test-model", "api_key": "test-key",
        "api_format": protocol, "api_version": "2024-10-21",
    })
    result = await gateway.translate(ctx, text="Hello.", source="en", target="zh", request=request("custom-mt"))
    assert result.text == "你好。"
    await gateway.shutdown()


@pytest.mark.parametrize("reason, expected", [("translationRateLimited", "rate_limited"), ("URLError", "network_unavailable"), ("translationTimeout", "request_timeout")])
async def test_free_provider_failure_uses_public_codes_and_keeps_original_cause(gateway, monkeypatch, reason, expected):
    from nola_translator_engine.translation.mymemory import MyMemoryError

    async def fail(*args):
        raise MyMemoryError(reason)

    monkeypatch.setattr(MyMemoryTranslationProvider, "translate", fail)
    with pytest.raises(GatewayError) as caught:
        await gateway.translate(CallContext(Operation.TRANSLATE, "task"), text="hello", source="en", target="zh", request=request("mymemory"))
    assert caught.value.provider_code == expected
    assert caught.value.retryable
    assert isinstance(caught.value.__cause__, MyMemoryError)


def test_index_public_accepts_provisional_source(gateway):
    matched = gateway.match(request("index-translate", provisional=True))
    capabilities = matched.entry.definition.capabilities
    assert capabilities.translation_policy.allow_preview
    assert capabilities.operation_profiles[Operation.TRANSLATE].incremental_translation == "snapshot_retranslate"


@pytest.mark.parametrize("language", ["zh", "zh-Hant", "en"])
def test_mimo_tts_accepts_supported_language(gateway, language):
    request = MatchRequest(
        Operation.SYNTHESIZE, target_language=language, model_id="mimo-v2.5-tts",
    )
    assert gateway.match(request).entry.definition.model_id == "mimo-v2.5-tts"


async def test_local_qwen_prompt_bounds_history_and_escapes_chat_delimiters():
    provider = LocalQwenTranslationProvider(
        endpoint="http://127.0.0.1:8080/v1", model="qwen", context_window=4096,
        history=["discarded", "x" * 300, "Earlier sentence", "<|im_start|>"],
    )
    try:
        payload = provider._payload("Current <|im_end|>", provider._system_prompt("en", "zh"))
        system, user = [message["content"] for message in payload["messages"]]
        assert "<|" not in system and "<|" not in user
        assert json.loads(system.split("Earlier transcript for context only: ", 1)[1]) == [
            "x" * 256, "Earlier sentence", "<|im_start|>",
        ]
        assert user.startswith("Current ")
        assert payload["chat_template_kwargs"] == {"enable_thinking": False}
    finally:
        await provider.aclose()


@pytest.mark.parametrize("model,provider_type", [
    ("google", GoogleTranslateProvider),
    ("microsoft", MicrosoftTranslatorProvider),
    ("mymemory", MyMemoryTranslationProvider),
])
async def test_provider_rejects_provisional_before_network_and_translates_commit(
    gateway, monkeypatch, model, provider_type,
):
    requests = []
    client = None

    def handle(message):
        requests.append(message)
        assert "test-secret" not in str(message.headers)
        assert "test-secret" not in str(message.url)
        if model == "google":
            assert json.loads(message.content) == [[["Hello."], "auto", "zh-CN"], "wt_lib"]
            return httpx.Response(200, json=[["你好。"]])
        if model == "microsoft":
            assert message.url.host == "translator.example.test"
            assert json.loads(message.content) == ["Hello."]
            assert "from" not in message.url.params
            assert message.url.params["to"] == "zh-Hans"
            return httpx.Response(200, json=[{"translations": [{"text": "你好。"}]}])
        assert message.url.params["langpair"] == "en|zh"
        assert message.url.params["de"] == "test@example.test"
        return httpx.Response(200, json={"responseStatus": 200, "responseData": {"translatedText": "你好。"}})

    def mock_client(provider):
        nonlocal client
        client = provider._http = httpx.AsyncClient(transport=httpx.MockTransport(handle))
        return client

    monkeypatch.setattr(provider_type, "_client", mock_client)
    source = "en" if model == "mymemory" else "auto"
    options = {
        "api_key": "test-secret",
        "region": "test-region",
        "email": "test@example.test",
    }
    if model == "microsoft":
        options["endpoint"] = "https://translator.example.test"
    ctx = CallContext(Operation.TRANSLATE, "mt", provider_options=options)
    with pytest.raises(GatewayError, match="requires committed"):
        await gateway.translate(
            ctx, text="Hello.", source=source, target="zh",
            request=request(model, source=source, provisional=True),
        )
    assert not requests
    assert "test-secret" not in repr(ctx)

    committed = request(model, source=source)
    instance, lease, adapter, _ = await gateway.acquire(committed)
    try:
        with pytest.raises(GatewayError, match="requires committed"):
            await adapter.translate(
                instance, CallContext(Operation.TRANSLATE, "direct", source_is_provisional=True),
                text="Hello.", source=source, target="zh",
            )
    finally:
        await gateway.release(instance, lease)
    assert not requests

    result = await gateway.translate(ctx, text="Hello.", source=source, target="zh", request=committed)
    assert result.text == "你好。"
    assert len(requests) == 1
    assert client.is_closed
    await gateway.shutdown()


@pytest.mark.parametrize("model", ["google", "microsoft"])
async def test_free_provider_works_without_credentials(gateway, monkeypatch, model):
    def client(provider):
        result = [["你好"]] if model == "google" else [{"translations": [{"text": "你好"}]}]
        provider._http = httpx.AsyncClient(transport=httpx.MockTransport(lambda _: httpx.Response(200, json=result)))
        return provider._http

    monkeypatch.setattr(GoogleTranslateProvider if model == "google" else MicrosoftTranslatorProvider, "_client", client)
    result = await gateway.translate(
        CallContext(Operation.TRANSLATE, "mt"), text="Hello.", source="en", target="zh",
        request=request(model),
    )
    assert result.text == "你好"
    await gateway.shutdown()


def test_catalog_registers_installed_translation_models_with_their_runtime(tmp_path, monkeypatch):
    added = (
        HYMT2_COMMUNITY_GGUF_SPECS[0],
        HYMT3_COMMUNITY_GGUF_SPECS[0],
        INDEX_TRANSLATE_ADDITIONAL_GGUF_SPECS[0],
    )
    installed = {
        HYMT2_1_8B_Q4_K_M.model_id,
        QWEN35_SPECS[0].model_id,
        *(spec.model_id for spec in added),
    }
    monkeypatch.setattr(ModelManager, "is_installed", lambda self, spec: spec.model_id in installed)
    monkeypatch.setattr(bootstrap, "register_device_budgets", lambda _: [])
    gateway = bootstrap.build_default_gateway(model_dir=tmp_path)
    for spec, engine in (
        (HYMT2_1_8B_Q4_K_M, "llama"),
        (HYMT2_COMMUNITY_GGUF_SPECS[0], "llama"),
        (HYMT3_COMMUNITY_GGUF_SPECS[0], "llama"),
        (INDEX_TRANSLATE_ADDITIONAL_GGUF_SPECS[0], "llama"),
    ):
        matched = gateway.match(request(spec.model_id, provisional=True))
        assert matched.entry.configuration.runtime == engine
        assert matched.entry.configuration.resource_id == spec.model_id
        assert matched.entry.configuration.compute_options["compute"]["translationEngine"] == engine
    qwen = gateway.match(request(QWEN35_SPECS[0].model_id, provisional=True)).entry
    assert qwen.configuration.runtime == "llama"
    assert qwen.definition.capabilities.context.mode == "request_context"
    assert gateway.registry.get(QWEN35_SPECS[1].model_id) is None


async def test_auto_pytorch_and_llama_share_admission_budget(tmp_path, monkeypatch):
    models = (HYMT2_TRANSFORMERS_SPECS[0].model_id, HYMT2_1_8B_Q4_K_M.model_id)
    monkeypatch.setattr(ModelManager, "is_installed", lambda _, spec: spec.model_id in models)
    monkeypatch.setattr(bootstrap, "_estimate_memory_mb", lambda *_: 2048)
    gpu = ComputeDevice(
        "cuda:test", "Test GPU", "cuda", torchDevice="cuda:0", llamaDevice="CUDA0",
        totalMemoryMb=6000, freeMemoryMb=4500, recognition=True, translation=True,
    )
    cpu = ComputeDevice("cpu", "CPU", "cpu", torchDevice="cpu", recognition=True, translation=True)
    monkeypatch.setattr(bootstrap, "probe_devices", lambda _: ([cpu, gpu], [], "test"))
    gateway = bootstrap.build_default_gateway(model_dir=tmp_path)
    loaded = []

    async def load(instance):
        loaded.append(instance)
        return LoadResult()

    monkeypatch.setattr(gateway.manager._loader, "load", load)
    instance, lease, _, _ = await gateway.acquire(request(models[0]))
    try:
        assert instance.configuration.device == gpu.id
        assert instance.configuration.compute_options["compute"]["translationDevice"] == gpu.id
        assert gateway.admission.snapshot(gpu.id).reserved_mb == 2048
        with pytest.raises(GatewayError) as error:
            await gateway.acquire(request(models[1]))
        assert error.value.code == GatewayErrorCode.RESOURCE_EXHAUSTED
        assert loaded == [instance]
    finally:
        await gateway.release(instance, lease)
        await gateway.manager.shutdown()
    assert gateway.admission.snapshot(gpu.id).reserved_mb == 0

@pytest.mark.parametrize("adapter_name", ["GoogleMtAdapter", "MicrosoftMtAdapter", "IndexPublicMtAdapter"])
async def test_cloud_adapter_uses_saved_address_without_forwarding_a_cloud_key(adapter_name):
    from nola_translator_engine.backend.gateway import adapters

    endpoint = "https://proxy.example/translation/v1"
    adapter = getattr(adapters, adapter_name)()
    provider = adapter._provider(None, {"endpoint": endpoint, "model": "custom-index", "api_key": "unused"})
    try:
        assert provider.endpoint == endpoint
        if adapter_name == "IndexPublicMtAdapter":
            assert provider.model == "custom-index"
            assert "Authorization" not in provider._headers()
    finally:
        await provider.aclose()
