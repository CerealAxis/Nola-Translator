import asyncio
import base64
import io
import json
import sys
import wave
from pathlib import Path
from types import ModuleType, SimpleNamespace

import numpy as np
import pytest

from nola_translator_engine import local_call
from nola_translator_engine.recognition import crisp_asr


@pytest.mark.parametrize(("device_count", "expected"), [(1, "cuda"), (0, "cpu")])
def test_crisp_session_loads_the_installed_cuda_library_or_falls_back(monkeypatch, tmp_path, device_count, expected):
    weights = tmp_path / "model.gguf"
    weights.touch()
    library = tmp_path / "crispasr.dll"
    used_libraries = []

    def open_session(_weights, **kwargs):
        used_libraries.append(kwargs.get("lib_path"))
        return SimpleNamespace(backend="sensevoice", close=lambda: None)

    monkeypatch.setitem(sys.modules, "crispasr", SimpleNamespace(Session=open_session))
    monkeypatch.setattr(crisp_asr, "crisp_acceleration_library", lambda: ("cuda", library))
    monkeypatch.setattr(crisp_asr, "cuda_device_count", lambda: device_count)
    runtime = crisp_asr.CrispAsrRuntime(weights, use_acceleration=True)
    runtime.load()
    try:
        assert runtime.execution_backend == expected
        assert used_libraries == [str(library) if device_count else None]
    finally:
        runtime.unload()


def wav_data_url(*, rate=16000, channels=1, frames=320):
    output = io.BytesIO()
    with wave.open(output, "wb") as audio:
        audio.setnchannels(channels)
        audio.setsampwidth(2)
        audio.setframerate(rate)
        audio.writeframes(np.zeros(frames * channels, dtype="<i2").tobytes())
    return "data:audio/wav;base64," + base64.b64encode(output.getvalue()).decode("ascii")


def test_audio_codec_uses_synthesizer_sample_rate_and_round_trips():
    payload = local_call.encode_audio(np.array([-1.0, 0.0, 0.5], dtype=np.float32), 22050)

    decoded = local_call.decode_audio(wav_data_url())
    raw = base64.b64decode(payload.split(",", 1)[1], validate=True)
    with wave.open(io.BytesIO(raw), "rb") as audio:
        assert audio.getframerate() == 22050
        assert audio.getnchannels() == 1
        assert audio.getsampwidth() == 2
    np.testing.assert_array_equal(decoded, np.zeros(320, dtype=np.float32))


def test_kokoro_long_text_is_split_before_synthesis_and_joined_with_pauses():
    class Session:
        def __init__(self):
            self.chunks = []

        def synthesize(self, text):
            self.chunks.append(text)
            if len(text) > 120:
                raise RuntimeError("synthesize returned no audio for backend 'kokoro'")
            return np.ones(8, dtype=np.float32)

    session = Session()
    output = local_call.synthesize_crisp_text(session, ' '.join(['Hello world.'] * 40))

    assert len(session.chunks) > 1
    assert all(len(chunk) <= 120 for chunk in session.chunks)
    assert output.size == len(session.chunks) * 8 + (len(session.chunks) - 1) * 2400


def test_audio_decoder_accepts_recordings_longer_than_five_minutes():
    frames = 16000 * 301
    assert local_call.decode_audio(wav_data_url(frames=frames)).size == frames


def test_finds_official_index_translate_projector_filename(tmp_path):
    projector = tmp_path / 'Index-Translate-2B.mmproj-Q8_0.gguf'
    projector.touch()

    assert local_call.find_vision_projector(tmp_path, 'Index-Translate-2B.Q4_K_M.gguf') == projector


def test_index_translate_public_image_request_uses_openai_image_url_payload(monkeypatch):
    from nola_translator_engine.translation import index_translate, network

    image = "data:image/png;base64,aGVsbG8="
    captured = {}

    def post_json(url, payload, headers):
        captured.update(url=url, payload=payload, headers=headers)
        return {"choices": [{"message": {"content": "translated"}}]}

    monkeypatch.setattr(network, "_post_json", post_json)
    runtime = SimpleNamespace(translation_provider=index_translate.IndexTranslatePublicProvider())
    result = asyncio.run(local_call.translate_image(runtime, {
        "image": image, "source": "en", "target": "zh", "text": "context",
    }))

    assert result == "translated"
    assert captured["url"] == index_translate.PUBLIC_ENDPOINT + "/chat/completions"
    assert captured["headers"]["User-Agent"] == "Index-Translate-Client/1.0"
    content = captured["payload"]["messages"][0]["content"]
    assert content[1] == {"type": "image_url", "image_url": {"url": image}}


def test_tts_device_selection_honors_request_and_cpu_fallback():
    devices = [SimpleNamespace(id="cpu", torchDevice="cpu", score=0, recognition=True),
        SimpleNamespace(id="cuda:test", torchDevice="cuda:0", score=20, recognition=True)]
    assert local_call.torch_device_for_tts(SimpleNamespace(recognitionDevice="auto", allowCpuFallback=True), devices) == "cuda:0"
    assert local_call.torch_device_for_tts(SimpleNamespace(recognitionDevice="missing", allowCpuFallback=True), devices) == "cpu"
    with pytest.raises(ValueError, match="Requested TTS device is unavailable"):
        local_call.torch_device_for_tts(SimpleNamespace(recognitionDevice="missing", allowCpuFallback=False), devices)


def test_crisp_tts_retries_runtime_error_on_cpu_after_unloading_vulkan(monkeypatch, tmp_path):
    from nola_translator_engine.recognition import crisp_asr

    events = []

    class FakeSession:
        def speakers(self):
            return []

        def output_sample_rate(self):
            return 24000

        def synthesize(self, _text):
            if events[-1] == "vulkan-loaded":
                raise RuntimeError("non-finite logits")
            return np.zeros(100, dtype=np.float32)

    class FakeCrispRuntime:
        def __init__(self, _weights, *, threads, use_acceleration, allow_cpu_fallback):
            assert threads == 2
            assert allow_cpu_fallback
            self.use_acceleration = use_acceleration
            self._session = FakeSession()

        def load(self):
            events.append("vulkan-loaded" if self.use_acceleration else "cpu-loaded")

        def unload(self):
            events.append("vulkan-unloaded" if self.use_acceleration else "cpu-unloaded")

    monkeypatch.setattr(crisp_asr, "CrispAsrRuntime", FakeCrispRuntime)
    monkeypatch.setattr(crisp_asr, "prepare_crisp_synthesis", lambda *_args: None)
    def retry_on_cpu(request):
        assert request["text"] == "Hello."
        return {"text": request["text"], "audio": "data:audio/wav;base64,AA==", "voices": []}
    monkeypatch.setattr(local_call, "retry_tts_on_cpu", retry_on_cpu)
    resources = SimpleNamespace(model_path=lambda _model_id: tmp_path,
        recognition_weight_path=lambda _model_id: tmp_path / "model.gguf",
        adapter_for=lambda _model_id: "crisp-tts")

    result = local_call.synthesize(resources, {"resourceId": "test-crisp-tts", "text": "Hello."},
        SimpleNamespace(cpuThreads=2, recognitionDevice="auto", allowCpuFallback=True, precision="auto", quantization="auto"))

    assert result["audio"].startswith("data:audio/wav;base64,")
    assert events == ["vulkan-loaded", "vulkan-unloaded"]


def test_llama_tts_synthesis_uses_prepared_server_and_returns_wav_data_url(tmp_path):
    wav = base64.b64decode(wav_data_url().split(',', 1)[1])
    calls = []
    manager = SimpleNamespace(
        tts_voices_sync=lambda: [],
        tts_sync=lambda text, **options: calls.append((text, options)) or wav,
    )
    resources = SimpleNamespace(model_path=lambda _model_id: tmp_path,
        adapter_for=lambda _model_id: 'llama.cpp')
    compute = SimpleNamespace(recognitionDevice='cpu', cpuThreads=2, precision='auto', quantization='auto')
    request = {
        'resourceId': 'tts-qwen3-tts-llama-1.7b-base-q4-k-m', 'text': 'Hello.',
        'language': 'en-US', 'conditioning': {'kind': 'engine-default'}, 'controls': {'seed': 7},
    }

    result = local_call.synthesize(resources, request, compute, manager)

    assert base64.b64decode(result['audio'].split(',', 1)[1]) == wav
    assert result['voices'] == []
    assert calls == [('Hello.', {'language': 'en-US', 'conditioning': {'kind': 'engine-default'},
                                 'voice': None, 'reference_audio': None, 'controls': {'seed': 7}})]


def test_kokoro_llama_tts_inspects_and_selects_embedded_voice(tmp_path):
    wav = base64.b64decode(wav_data_url().split(',', 1)[1])
    calls = []
    manager = SimpleNamespace(
        tts_voices_sync=lambda: ['af_heart', 'bf_emma'],
        tts_sync=lambda text, **options: calls.append((text, options)) or wav,
    )
    resources = SimpleNamespace(model_path=lambda _model_id: tmp_path,
        adapter_for=lambda _model_id: 'llama.cpp')
    compute = SimpleNamespace(recognitionDevice='cpu', cpuThreads=2, precision='auto', quantization='auto')
    request = {
        'resourceId': 'tts-kokoro-llama-f32', 'text': 'Hello.', 'language': 'en-GB',
        'conditioning': {'kind': 'preset', 'voiceId': 'bf_emma'}, 'controls': {'speed': 1.2},
    }

    assert local_call.synthesize(resources, {**request, 'inspect': True}, compute, manager) == {
        'text': '', 'voices': ['af_heart', 'bf_emma'],
    }
    result = local_call.synthesize(resources, request, compute, manager)

    assert result['voices'] == ['af_heart', 'bf_emma']
    assert calls == [('Hello.', {
        'language': 'en-GB', 'conditioning': {'kind': 'preset', 'voiceId': 'bf_emma'},
        'voice': 'bf_emma', 'reference_audio': None, 'controls': {'speed': 1.2},
    })]


async def test_prepare_llama_tts_selects_device_and_probes_audio_capability(monkeypatch, tmp_path):
    from nola_translator_engine.compute import ComputeDevice, ComputeOptions
    from unittest.mock import AsyncMock, Mock

    weights = tmp_path / 'model.gguf'
    projector = tmp_path / 'mmproj-model.gguf'
    weights.write_bytes(b'weights')
    projector.write_bytes(b'projector')
    manager = SimpleNamespace(
        mmproj_path=None, model_alias=None, chat_template='old',
        switch_gguf=Mock(return_value=True), configure_compute=Mock(),
        start=AsyncMock(return_value='cpu'), stop=AsyncMock(),
        require_output_modality_sync=Mock(),
    )
    cpu = ComputeDevice('cpu', 'CPU', 'cpu', 'cpu', recognition=True, translation=True)
    runtime = SimpleNamespace(
        llama_manager=manager,
        resources=SimpleNamespace(
            translation_gguf_path=lambda _model_id: weights,
            audio_projector_path=lambda _model_id: projector,
            model_path=lambda _model_id: tmp_path,
        ),
        _probe_compute_inventory=AsyncMock(return_value=([cpu], [], 'test')),
    )
    compute = ComputeOptions(recognitionDevice='cpu')

    await local_call.prepare_llama_tts(runtime, 'tts-qwen3-tts-llama-1.7b-base-q4-k-m', compute)

    manager.switch_gguf.assert_called_once_with(weights)
    assert manager.mmproj_path == projector
    assert manager.model_alias == 'tts-qwen3-tts-llama-1.7b-base-q4-k-m'
    manager.configure_compute.assert_called_once()
    manager.start.assert_awaited_once_with(timeout_s=120)
    manager.require_output_modality_sync.assert_called_once_with('audio')


async def test_qwen_text_server_removes_stale_audio_projector_before_start(tmp_path):
    from nola_translator_engine.compute import ComputeDevice, ComputeOptions
    from unittest.mock import AsyncMock, Mock

    model_id = 'qwen35-0.8b-q4-k-m'
    weights = tmp_path / 'model.gguf'
    projector = tmp_path / 'mmproj.gguf'
    weights.write_bytes(b'weights')
    projector.write_bytes(b'projector')
    events = []

    async def stop():
        events.append('stop')

    async def start():
        assert manager.mmproj_path is None
        events.append('start')
        return 'cpu'

    manager = SimpleNamespace(
        mmproj_path=projector, model_alias=model_id, chat_template=None,
        switch_gguf=Mock(return_value=False), configure_compute=Mock(),
        stop=AsyncMock(side_effect=stop), start=AsyncMock(side_effect=start),
    )
    cpu = ComputeDevice('cpu', 'CPU', 'cpu', 'cpu', recognition=True, translation=True)
    compute = ComputeOptions(translationDevice='cpu')
    runtime = SimpleNamespace(
        llama_manager=manager,
        resources=SimpleNamespace(translation_gguf_path=lambda _model_id: weights),
        _probe_compute_inventory=AsyncMock(return_value=([cpu], [], 'test')),
        _local_call_language_model=(model_id, compute.model_dump_json()),
    )

    await local_call._start_qwen_server(runtime, model_id, compute)

    manager.switch_gguf.assert_called_once_with(weights)
    manager.stop.assert_awaited_once()
    manager.start.assert_awaited_once()
    manager.configure_compute.assert_called_once()
    assert events == ['stop', 'start']


def test_tts_cpu_retry_uses_offline_worker_and_drops_unrelated_environment(monkeypatch, tmp_path):
    captured = {}

    def fake_run(args, **options):
        captured["args"] = args
        captured["options"] = options
        return SimpleNamespace(returncode=0, stdout='{"text":"Hello.","audio":"data:audio/wav;base64,AA==","voices":[]}')

    monkeypatch.setattr(local_call.subprocess, "run", fake_run)
    monkeypatch.setenv("NOLA_TRANSLATOR_MODEL_DIR", str(tmp_path))
    monkeypatch.setenv("OPENAI_API_KEY", "should-not-be-in-child-environment")
    request = {"kind": "tts", "resourceId": "tts-model", "config": {"compute": {"recognitionDevice": "auto"}}, "text": "Hello."}

    response = local_call.retry_tts_on_cpu(request)

    assert response["audio"].startswith("data:audio/wav;base64,")
    assert captured["args"][1:4] == ["-I", "-X", "utf8"]
    child_request = json.loads(captured["options"]["input"])
    assert child_request["config"]["compute"]["recognitionDevice"] == "cpu"
    assert captured["options"]["env"]["HF_HUB_OFFLINE"] == "1"
    assert "OPENAI_API_KEY" not in captured["options"]["env"]
    assert "shell" not in captured["options"]


@pytest.mark.parametrize("rate,channels", [(22050, 1), (16000, 2)])
def test_decode_audio_rejects_non_normalized_input(rate, channels):
    with pytest.raises(ValueError, match="mono 16 kHz PCM16"):
        local_call.decode_audio(wav_data_url(rate=rate, channels=channels))


def test_cloud_asr_uses_final_source_text_and_keeps_runtime_until_worker_shutdown(monkeypatch, tmp_path):
    class FakeRuntime:
        def __init__(self, model_root, _emit):
            self.status_path = Path(model_root) / ".runtime" / "engine-status.json"
            self.resources = SimpleNamespace(record=lambda _model_id: SimpleNamespace(installed=True, kind="recognitionModel"))
            self.closed = False
            runtime_instances.append(self)
            self._write_engine_status()

        async def _configure_device_plan(self, _command):
            return None

        async def close(self):
            self._remove_engine_status()
            self.closed = True

        def _write_engine_status(self):
            self.status_path.parent.mkdir(parents=True, exist_ok=True)
            self.status_path.write_text("worker", encoding="utf8")

        def _remove_engine_status(self):
            self.status_path.unlink(missing_ok=True)

    runtime_instances = []
    class FakeRecognizer:
        def __init__(self, _config):
            self.on_update = None
            self.closed = False

        async def start(self):
            return None

        async def accept(self, _frame):
            return [SimpleNamespace(segment_id="seg-2", source_text="world", started_at_ms=20)]

        async def flush(self, _end_ms):
            return [SimpleNamespace(segment_id="seg-1", source_text="hello", started_at_ms=0)]

        async def close(self):
            self.closed = True

    recognizer_instances = []

    def create_recognizer(config, *, latency_detection=False):
        assert not latency_detection
        recognizer = FakeRecognizer(config)
        recognizer_instances.append(recognizer)
        return recognizer

    runtime_module = ModuleType("nola_translator_engine.runtime")
    runtime_module.EngineRuntime = FakeRuntime
    monkeypatch.setitem(sys.modules, "nola_translator_engine.runtime", runtime_module)
    monkeypatch.setattr("nola_translator_engine.recognition.minimax.MiniMaxRecognizer", create_recognizer)
    monkeypatch.setenv("NOLA_TRANSLATOR_MODEL_DIR", str(tmp_path))
    config = {
        "recognitionProvider": "minimax",
        "recognitionModelId": "test-asr",
        "sourceLanguage": "auto",
        "targetLanguages": [],
        "translationProvider": "local",
    }

    async def run_inference():
        runtime = local_call.create_runtime()
        try:
            result = await local_call.infer({"kind": "asr", "resourceId": "test-asr", "config": config,
                "audio": wav_data_url(frames=640)}, runtime)
            assert not runtime.closed
            return result
        finally:
            await runtime.close()

    result = asyncio.run(run_inference())

    assert result == {"text": "hello world"}
    assert recognizer_instances[0].closed
    assert runtime_instances[0].closed
    assert not (tmp_path / ".runtime" / "engine-status.json").exists()



async def test_offline_batch_calls_native_batch_once_and_keeps_result_order(monkeypatch):
    from unittest.mock import AsyncMock
    from nola_translator_engine.translation.base import ProviderTranslation

    batch = AsyncMock(return_value=[ProviderTranslation("first", ("en", "zh")), ProviderTranslation("second", ("en", "zh"))])
    runtime = SimpleNamespace(translation_provider=SimpleNamespace(translate_batch=batch))
    prepare = AsyncMock()
    monkeypatch.setattr(local_call, "infer", prepare)
    requests = [{"kind": "mt", "config": {}, "resourceId": "fixture", "text": text, "source": "en", "target": "zh"}
                for text in ("one", "two")]
    assert await local_call.infer_batch(requests, runtime) == [{"text": "first"}, {"text": "second"}]
    batch.assert_awaited_once_with(["one", "two"], "en", "zh")
    prepare.assert_awaited_once_with(requests[0], runtime, prepare_only=True)
    requests[1]["target"] = "ja"
    with pytest.raises(ValueError, match="language pair"):
        await local_call.infer_batch(requests, runtime)


async def test_local_call_runs_crisp_mt_through_device_load_and_native_translation(tmp_path, monkeypatch):
    from unittest.mock import AsyncMock
    from nola_translator_engine.compute import ComputeDevice
    from nola_translator_engine.models.registry import CustomFile, CustomModelEntry
    from nola_translator_engine.runtime import EngineRuntime
    from nola_translator_engine.translation.crisp import CrispTranslationRuntime

    runtime = EngineRuntime(tmp_path / 'models', lambda _event: None)
    entry = runtime.resources.registry.put(CustomModelEntry(
        repo='local/crisp-mt-test',
        revision='test',
        adapter_id='crisp-mt',
        slot='translation',
        name='Crisp MT test model',
        files=(CustomFile('model.gguf', 1, sha256='0' * 64),),
        languages=('en', 'zh'),
    ))
    model_id = entry.resource_id
    monkeypatch.setattr(runtime.resources, 'is_installed', lambda _model_id: True)
    monkeypatch.setattr(runtime.resources.models, 'is_installed', lambda _spec: True)
    runtime._probe_compute_inventory = AsyncMock(return_value=(
        [ComputeDevice('cpu', 'CPU', 'cpu', torchDevice='cpu', recognition=True, translation=True)],
        [], 1,
    ))
    calls = []

    class Session:
        backend = 'm2m100-wmt21'

        def translate_text(self, text, source, target, *, max_tokens):
            calls.append((text, source, target, max_tokens))
            return 'translated'

        def close(self):
            pass

    def load(crisp_runtime):
        if crisp_runtime._session is None:
            crisp_runtime._session = Session()

    monkeypatch.setattr(CrispTranslationRuntime, 'load', load)
    config = {
        'recognitionProvider': 'aliyun', 'translationProvider': 'local',
        'translationModelId': model_id, 'sourceLanguage': 'en', 'targetLanguages': ['zh'],
        'compute': {'translationEngine': 'crisp'},
    }
    request = {
        'kind': 'mt', 'resourceId': model_id, 'config': config,
        'text': 'hello', 'source': 'en', 'target': 'zh',
    }

    try:
        assert await local_call.infer(request, runtime) == {'text': 'translated'}
        assert calls == [('hello', 'en', 'zh', 512)]
        assert runtime.translation_provider.name == 'crisp-mt'
        assert runtime._translation_device.id == 'cpu'
    finally:
        await runtime.close()


def test_qwen_tts_batch_generates_and_encodes_each_result(tmp_path, monkeypatch):
    from nola_translator_engine.compute import ComputeOptions
    from unittest.mock import Mock

    (tmp_path / "config.json").write_text(json.dumps({"model_type": "qwen3_tts", "tts_model_type": "custom_voice"}))
    compute = ComputeOptions()
    requests = [{"resourceId": "tts-fixture", "text": "one", "voice": "Alice"},
                {"resourceId": "tts-fixture", "text": "two", "voice": "Bob"}]
    generate = Mock(return_value=([np.ones(16), np.ones(32)], 22050))
    model = SimpleNamespace(get_supported_speakers=lambda: ["Alice", "Bob"], generate_custom_voice=generate)
    key = ("tts-fixture", compute.recognitionDevice, compute.cpuThreads, compute.precision, compute.quantization)
    monkeypatch.setitem(local_call._TTS_CACHE, key, model)
    resources = SimpleNamespace(model_path=lambda _: tmp_path)
    monkeypatch.setattr(local_call, "synthesize", lambda *args: {"voices": ["Alice", "Bob"]})
    results = local_call.synthesize_batch(resources, requests, compute)
    assert [item["text"] for item in results] == ["one", "two"]
    assert all(item["audio"].startswith("data:audio/wav;base64,") for item in results)
    generate.assert_called_once_with(
        text=["one", "two"], speaker=["Alice", "Bob"], language="Auto", max_new_tokens=32,
    )


@pytest.mark.parametrize('initial_slots', [1, 3])
async def test_llama_asr_offline_slots_configure_actual_manager_before_start(monkeypatch, tmp_path, initial_slots):
    from nola_translator_engine.runtime import EngineRuntime
    from nola_translator_engine.translation.llama_server import LlamaServerManager
    from nola_translator_engine.compute import ComputeDevice
    from unittest.mock import AsyncMock

    starts = []
    async def start(manager, **kwargs):
        assert not manager.ready
        starts.append(manager.parallel_requests)
        manager._ready = True
        return 'cpu'

    monkeypatch.setattr(LlamaServerManager, 'start', start)
    monkeypatch.setattr(LlamaServerManager, '_chat_locked', lambda self, *args, **kwargs: 'language English<asr_text>hello')
    runtime = EngineRuntime.__new__(EngineRuntime)
    runtime.llama_manager = LlamaServerManager()
    runtime.resources = SimpleNamespace(
        record=lambda _: SimpleNamespace(installed=True, kind='recognitionModel'),
        model_path=lambda _: tmp_path, adapter_for=lambda _: 'llama-asr', registry={},
        translation_gguf_path=lambda _: tmp_path / 'model.gguf',
        audio_projector_path=lambda _: tmp_path / 'audio.gguf', translation_chat_template=lambda _: None)
    runtime.active_model_id = None
    runtime._active_recognition_runtime = None
    runtime._recognition_device = runtime._translation_device = ComputeDevice('cpu', 'CPU', 'cpu', 'cpu', recognition=True)
    runtime._llama_threads = 2
    runtime._emit_update = lambda _: None
    runtime._configure_device_plan = AsyncMock()
    config = {'recognitionProvider': 'local', 'recognitionModelId': 'fixture', 'sourceLanguage': 'en',
              'targetLanguages': [], 'translationProvider': 'local'}
    first = {'kind': 'asr', 'resourceId': 'fixture', 'config': config, 'audio': wav_data_url(), 'max_concurrency': initial_slots}
    await local_call.infer(first, runtime, prepare_only=True)
    manager = runtime._recognition_runtime().manager
    assert manager is not runtime.llama_manager
    requests = [{**first, 'max_concurrency': 3} for _ in range(3)]
    assert await local_call.infer_batch(requests, runtime) == [{'text': 'hello', 'language': 'en'}] * 3
    assert starts == ([1, 3] if initial_slots == 1 else [3])
    assert manager.parallel_requests == 3
