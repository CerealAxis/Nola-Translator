"""Owner-scoped inference worker using the same installed models and compute policy as captions.

The dedicated process reuses loaded models until cancellation, model changes, or owner shutdown.
It never replaces caption weights or capture state. stdin/stdout carry private JSON lines.
"""
from __future__ import annotations

import asyncio
import base64
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import wave

import numpy as np

_TTS_CACHE = {}


def load_qwen3_tts(root: Path, device: str):
    from .synthesis.qwen3_tts import load_qwen3_tts as load

    return load(root, device)


def _qwen3_tts_max_new_tokens(text: str | list[str]) -> int:
    values = text if isinstance(text, list) else [text]
    characters = max((len(value.strip()) for value in values), default=0)
    return min(2048, max(32, characters * 4))


def generate_qwen3_tts(model, mode: str | None, text: str, voice: str | None = None,
                      *, language: str = 'auto', conditioning: dict | None = None,
                      reference_audio: str | None = None, controls: dict | None = None):
    seed = (controls or {}).get('seed', (conditioning or {}).get('seed'))
    if seed is not None:
        import torch
        with torch.random.fork_rng():
            torch.manual_seed(seed)
            condition = {key: value for key, value in (conditioning or {}).items() if key != 'seed'}
            control = {key: value for key, value in (controls or {}).items() if key != 'seed'}
            return generate_qwen3_tts(model, mode, text, voice, language=language, conditioning=condition,
                reference_audio=reference_audio, controls=control)
    language_names = {'zh': 'Chinese', 'en': 'English', 'ja': 'Japanese', 'ko': 'Korean',
        'de': 'German', 'fr': 'French', 'ru': 'Russian', 'pt': 'Portuguese', 'es': 'Spanish',
        'it': 'Italian', 'auto': 'Auto'}
    language = language_names.get(language.split('-')[0].lower(), language)
    conditioning, controls = conditioning or {}, controls or {}
    max_new_tokens = _qwen3_tts_max_new_tokens(text)
    if mode == 'custom_voice':
        voices = model.get_supported_speakers() or []
        speaker = conditioning.get('voiceId') or voice or (voices[0] if voices else None)
        if not speaker:
            raise ValueError('This Qwen3-TTS model does not expose a selectable speaker')
        if isinstance(speaker, str) and speaker not in voices:
            raise ValueError('Unknown Qwen3-TTS speaker')
        kwargs = {'max_new_tokens': max_new_tokens}
        if controls.get('instruct'):
            kwargs['instruct'] = controls['instruct']
        return model.generate_custom_voice(text=text, speaker=speaker, language=language, **kwargs)
    if mode == 'voice_design':
        description = conditioning.get('description')
        if conditioning.get('kind') != 'design' or not description:
            raise ValueError('VoiceDesign requires a saved design description')
        recipe = conditioning.get('recipe') or {}
        schema = conditioning.get('recipeSchema', 'nola-description-v1')
        if schema == 'qwen3-tts-generation-v1':
            allowed = {'do_sample', 'temperature', 'top_p', 'top_k', 'repetition_penalty', 'max_new_tokens'}
            if recipe.keys() - allowed:
                raise ValueError('Unsupported Qwen3-TTS recipe parameter')
            parameters = dict(recipe)
            requested_limit = parameters.get('max_new_tokens', max_new_tokens)
            if isinstance(requested_limit, bool) or not isinstance(requested_limit, int) or requested_limit <= 0:
                raise ValueError('Invalid Qwen3-TTS max_new_tokens')
            parameters['max_new_tokens'] = min(requested_limit, max_new_tokens)
        elif schema == 'nola-description-v1' and not (recipe.keys() - {'galleryId'}):
            parameters = {'max_new_tokens': max_new_tokens}
        else:
            raise ValueError('Unsupported voice design recipe')
        return model.generate_voice_design(text=text, language=language, instruct=description, **parameters)
    if conditioning.get('kind') != 'reference-audio' or not reference_audio:
        raise ValueError('This Base model needs a reference voice')
    import soundfile as sf
    samples, sample_rate = sf.read(io.BytesIO(base64.b64decode(reference_audio.split(',', 1)[1], validate=True)), dtype='float32')
    if samples.ndim > 1:
        samples = samples.mean(axis=1)
    transcript = conditioning.get('transcript')
    if not transcript:
        raise ValueError('Voice cloning requires the reference transcript')
    return model.generate_voice_clone(text=text, language=language, ref_audio=(samples, sample_rate),
                                      ref_text=transcript, non_streaming_mode=True,
                                      max_new_tokens=max_new_tokens)


def torch_device_for_tts(compute, devices) -> str:
    requested = compute.recognitionDevice
    if requested == 'auto':
        selected = max((item for item in devices if item.torchDevice and item.recognition), key=lambda item: item.score, default=None)
        return selected.torchDevice if selected else 'cpu'
    selected = next((item for item in devices if item.id == requested and item.torchDevice and item.recognition), None)
    if selected:
        return selected.torchDevice
    if compute.allowCpuFallback:
        return 'cpu'
    raise ValueError(f'Requested TTS device is unavailable: {requested}')


def find_vision_projector(model_dir: Path, model_name: str) -> Path | None:
    """Find the matching projector; official Index files put `mmproj` after the model name."""
    family = Path(model_name).name.split('.', 1)[0]
    candidates = [path for path in model_dir.rglob(f'{family}.mmproj*.gguf') if path.is_file()]
    if not candidates:
        candidates = [path for path in model_dir.rglob('*mmproj*.gguf') if path.is_file()]
    return next((path for path in sorted(candidates, key=lambda item: ('q8_0' not in item.name.casefold(), item.name.casefold()))), None)


def retry_tts_on_cpu(request, model_dir=None):
    cpu_request = dict(request)
    config = dict(request['config'])
    compute = dict(config.get('compute') or {})
    compute['recognitionDevice'] = 'cpu'
    config['compute'] = compute
    cpu_request['config'] = config

    import_paths = list(dict.fromkeys(str(Path(path).resolve()) for path in sys.path if path))
    native_paths = [str(Path(sys.executable).resolve().parent)]
    for path in import_paths:
        root = Path(path)
        if (root / 'torch' / '__init__.py').is_file():
            native_paths.extend((path, str(root / 'Library' / 'bin'), str(root / 'bin')))
        if (root / 'crispasr' / '__init__.py').is_file():
            native_paths.extend((path, str(root / 'crispasr' / 'vulkan')))
    bootstrap = (
        'import os,sys,runpy; '
        f'sys.path[:0]={json.dumps(import_paths)}; '
        f'_nola_dll_handles=[os.add_dll_directory(p) for p in {json.dumps(list(dict.fromkeys(native_paths)))} if os.name == "nt" and os.path.isdir(p)]; '
        'runpy.run_module("nola_translator_engine.local_call", run_name="__main__")'
    )
    env = {key: os.environ[key] for key in (
        'SystemRoot', 'WINDIR', 'PATH', 'TEMP', 'TMP', 'TMPDIR',
        'NOLA_TRANSLATOR_MODEL_DIR', 'NOLA_TRANSLATOR_LLAMA_DIR', 'NOLA_TEXT_PROCESSING_PATH',
        'NOLA_BUNDLED_PYTHON_COMPONENTS',
    ) if key in os.environ}
    env.update(HF_HUB_OFFLINE='1', TRANSFORMERS_OFFLINE='1', PYTHONIOENCODING='utf-8')
    if model_dir is not None:
        env['NOLA_TRANSLATOR_MODEL_DIR'] = str(model_dir)
    result = subprocess.run(
        [sys.executable, '-I', '-X', 'utf8', '-c', bootstrap],
        input=json.dumps(cpu_request), capture_output=True, text=True, encoding='utf-8', errors='replace',
        cwd=str(Path(sys.executable).resolve().parent), env=env, timeout=10 * 60,
        creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0),
    )
    if result.returncode != 0:
        raise RuntimeError('CPU TTS retry worker failed')
    try:
        response = json.loads(result.stdout)
    except json.JSONDecodeError as error:
        raise RuntimeError('CPU TTS retry worker returned an invalid response') from error
    if response.get('error'):
        raise RuntimeError(response['error'])
    return response


def decode_audio(data: str) -> np.ndarray:
    raw = base64.b64decode(data.split(',', 1)[-1], validate=True)
    with wave.open(io.BytesIO(raw), 'rb') as source:
        if source.getnchannels() != 1 or source.getsampwidth() != 2 or source.getframerate() != 16000:
            raise ValueError('Audio must be mono 16 kHz PCM16 WAV')
        return np.frombuffer(source.readframes(source.getnframes()), dtype='<i2').astype(np.float32) / 32768


def encode_audio(audio, rate: int) -> str:
    values = np.asarray(audio, dtype=np.float32).squeeze()
    if values.ndim != 1 or not values.size or not np.isfinite(values).all():
        raise ValueError('Synthesizer returned invalid audio')
    if not isinstance(rate, (int, np.integer)) or rate < 8000 or rate > 192000:
        raise ValueError('Synthesizer returned an invalid sample rate')
    pcm = np.rint(np.clip(values, -1, 32767 / 32768) * 32768).astype('<i2').tobytes()
    output = io.BytesIO()
    with wave.open(output, 'wb') as target:
        target.setnchannels(1)
        target.setsampwidth(2)
        target.setframerate(rate)
        target.writeframes(pcm)
    return 'data:audio/wav;base64,' + base64.b64encode(output.getvalue()).decode('ascii')


def split_crisp_tts_text(text: str, max_chars: int = 120) -> list[str]:
    """Keep Kokoro chunks below its finite phoneme context while preserving sentence boundaries."""
    remaining = text.strip()
    chunks = []
    punctuation = '.!?。！？;；\n'
    while len(remaining) > max_chars:
        window = remaining[:max_chars]
        boundary = max((window.rfind(mark) for mark in punctuation), default=-1)
        if boundary < max_chars // 2:
            boundary = window.rfind(' ')
            end = boundary if boundary >= max_chars // 2 else max_chars
        else:
            end = boundary + 1
        chunk = remaining[:end].strip()
        if chunk:
            chunks.append(chunk)
        remaining = remaining[end:].strip()
    if remaining:
        chunks.append(remaining)
    return chunks


def synthesize_crisp_text(session, text: str) -> np.ndarray:
    """Generate long Kokoro text in bounded pieces and insert short natural pauses."""
    chunks = split_crisp_tts_text(text)
    if not chunks:
        raise ValueError('Speech synthesis text is empty')
    audio = []
    for chunk in chunks:
        samples = np.asarray(session.synthesize(chunk), dtype=np.float32).squeeze()
        if samples.ndim != 1 or not samples.size:
            raise RuntimeError('CrispASR returned an empty audio chunk')
        audio.append(samples)
    if len(audio) == 1:
        return audio[0]
    silence = np.zeros(2400, dtype=np.float32)
    combined = []
    for index, samples in enumerate(audio):
        if index:
            combined.append(silence)
        combined.append(samples)
    return np.concatenate(combined)


def _tts_key(model_id, compute):
    return (model_id, compute.recognitionDevice, compute.cpuThreads, compute.precision, compute.quantization)


def synthesize(resources, request, compute, llama_manager=None):
    from .recognition.crisp_asr import CrispAsrRuntime, condition_qwen3_synthesis, crisp_synthesis_voices, prepare_crisp_synthesis, select_crisp_voice
    model_id = request['resourceId']
    root = resources.model_path(model_id)
    adapter = resources.adapter_for(model_id)
    cache_key = _tts_key(model_id, compute)
    if adapter == 'piper-onnx':
        from .synthesis.piper_onnx import PiperOnnxRuntime

        cache_key = (*cache_key, compute.allowCpuFallback)
        runtime = _TTS_CACHE.get(cache_key)
        if runtime is None:
            runtime = PiperOnnxRuntime(
                root, use_acceleration=compute.recognitionDevice != 'cpu',
                allow_cpu_fallback=compute.allowCpuFallback,
            )
            runtime.load()
            _TTS_CACHE[cache_key] = runtime
        try:
            voices = runtime.voices()
            if request.get('inspect'):
                return {'text': '', 'voices': voices}
            condition = request.get('conditioning') or {}
            voice = condition.get('voiceId') if condition.get('kind') == 'preset' else request.get('voice')
            controls = request.get('controls') or {}
            audio = runtime.synthesize_data_uri(
                request['text'], voice=voice, speed=controls.get('speed'), volume=controls.get('volume'),
            )
            return {'text': request['text'], 'audio': audio, 'voices': voices}
        except Exception:
            _TTS_CACHE.pop(cache_key, None)
            runtime.unload()
            raise
    if adapter in ('kokoro-onnx', 'kokoro-pytorch', 'moss-tts-onnx'):
        from .synthesis.kokoro import KokoroOnnxRuntime, KokoroPytorchRuntime

        cache_key = (*cache_key, compute.allowCpuFallback)
        runtime = _TTS_CACHE.get(cache_key)
        if runtime is None:
            if adapter == 'moss-tts-onnx':
                from .synthesis.moss_nano import MossNanoRuntime
                runtime = MossNanoRuntime(root)
            elif adapter == 'kokoro-onnx':
                runtime = KokoroOnnxRuntime(
                    root, use_acceleration=compute.recognitionDevice != 'cpu',
                    allow_cpu_fallback=compute.allowCpuFallback,
                )
            else:
                from .compute import probe_devices
                devices, _, _ = probe_devices(None)
                runtime = KokoroPytorchRuntime(root, device=torch_device_for_tts(compute, devices))
            runtime.load()
            _TTS_CACHE[cache_key] = runtime
        try:
            voices = runtime.voices()
            if request.get('inspect'):
                return {'text': '', 'voices': voices}
            condition = request.get('conditioning') or {}
            voice = condition.get('voiceId') if condition.get('kind') == 'preset' else request.get('voice')
            controls = request.get('controls') or {}
            audio = runtime.synthesize_data_uri(
                request['text'], voice=voice,
                language=request.get('language') or request.get('target') or 'en',
                speed=controls.get('speed'), volume=controls.get('volume'),
            )
            return {'text': request['text'], 'audio': audio, 'voices': voices}
        except Exception:
            _TTS_CACHE.pop(cache_key, None)
            runtime.unload()
            raise
    if adapter == 'crisp-tts' or '-crisp-' in model_id:
        def run_crisp(use_acceleration):
            key = (*cache_key, use_acceleration)
            runtime = _TTS_CACHE.get(key)
            if runtime is None:
                runtime = CrispAsrRuntime(resources.recognition_weight_path(model_id), threads=compute.cpuThreads or 4,
                    use_acceleration=use_acceleration, allow_cpu_fallback=compute.allowCpuFallback)
                runtime.load()
                _TTS_CACHE[key] = runtime
            try:
                session = runtime._session
                condition = request.get('conditioning') or {}
                if 'qwen3-tts' in model_id.casefold():
                    condition_qwen3_synthesis(session, root, condition, request.get('reference_audio'))
                else:
                    prepare_crisp_synthesis(session, root)
                voices = crisp_synthesis_voices(session, root)
                if request.get('inspect'):
                    return {'text': '', 'voices': voices}
                voice = condition.get('voiceId') if condition.get('kind') == 'preset' else request.get('voice')
                select_crisp_voice(session, voices, voice)
                sample_rate = session.output_sample_rate()
                if sample_rate <= 0:
                    raise ValueError('Selected CrispASR model does not provide speech synthesis')
                audio = synthesize_crisp_text(session, request['text']) if 'kokoro' in model_id.casefold() else session.synthesize(request['text'])
                encoded_audio = encode_audio(audio, sample_rate)
                if 'qwen3-tts' in model_id.casefold() and condition.get('kind') == 'reference-audio':
                    _TTS_CACHE.pop(key, None)
                    runtime.unload()
                return {'text': request['text'], 'audio': encoded_audio, 'voices': voices}
            except Exception:
                _TTS_CACHE.pop(key, None)
                runtime.unload()
                raise

        use_acceleration = compute.recognitionDevice != 'cpu'
        retry_on_cpu = False
        try:
            return run_crisp(use_acceleration)
        except RuntimeError:
            if not use_acceleration or not compute.allowCpuFallback:
                raise
            retry_on_cpu = True
        if retry_on_cpu:
            # A fresh process is needed because CrispASR retains native backend state after unload.
            return retry_tts_on_cpu(request)
    if adapter == 'llama.cpp' or '-llama-' in model_id:
        if llama_manager is None:
            raise ValueError('The llama.cpp TTS runtime is not prepared')
        voices = llama_manager.tts_voices_sync() if 'kokoro' in model_id.casefold() else []
        if request.get('inspect'):
            return {'text': '', 'voices': voices}
        condition = request.get('conditioning') or {}
        voice = condition.get('voiceId') if condition.get('kind') == 'preset' else request.get('voice')
        if voice and voices and voice not in voices:
            raise ValueError('Selected voice is not provided by this model')
        wav = llama_manager.tts_sync(request['text'],
            language=request.get('language') or request.get('target') or 'auto',
            conditioning=request.get('conditioning'), voice=voice,
            reference_audio=request.get('reference_audio'),
            controls=request.get('controls'))
        return {'text': request['text'],
                'audio': 'data:audio/wav;base64,' + base64.b64encode(wav).decode('ascii'), 'voices': voices}
    model = _TTS_CACHE.get(cache_key)
    config = _TTS_CACHE[(*cache_key, 'config')] if model is not None else json.loads((root / 'config.json').read_text(encoding='utf8'))
    if config.get('model_type') == 'qwen3_tts':
        if model is None:
            from .compute import probe_devices
            devices, _, _ = probe_devices(None)
            model = load_qwen3_tts(root, torch_device_for_tts(compute, devices))
            _TTS_CACHE[(*cache_key, 'config')] = config
            _TTS_CACHE[cache_key] = model
        voices = model.get_supported_speakers() or []
        if request.get('inspect'):
            return {'text': '', 'voices': voices}
        wavs, rate = generate_qwen3_tts(model, config.get('tts_model_type'), request['text'], request.get('voice'),
            language=request.get('language') or request.get('target') or 'auto', conditioning=request.get('conditioning'),
            reference_audio=request.get('reference_audio'), controls=request.get('controls'))
        return {'text': request['text'], 'audio': encode_audio(wavs[0], rate), 'voices': voices}
    from transformers import AutoConfig, AutoModelForTextToWaveform, AutoModelForTextToSpectrogram, pipeline
    from .translation.transformers_causal import load_verified_model
    if model is None:
        metadata = AutoConfig.from_pretrained(str(root), local_files_only=True, trust_remote_code=False)
        loader = AutoModelForTextToWaveform if type(metadata) in AutoModelForTextToWaveform._model_mapping else AutoModelForTextToSpectrogram
        model = load_verified_model(loader, root)
        _TTS_CACHE[(*cache_key, 'config')] = config
        _TTS_CACHE[cache_key] = model
    if request.get('inspect'):
        return {'text': '', 'voices': []}
    pipeline_key = (*cache_key, 'pipeline')
    audio_pipeline = _TTS_CACHE.get(pipeline_key)
    if audio_pipeline is None:
        from .compute import probe_devices
        devices, _, _ = probe_devices(None)
        audio_pipeline = pipeline('text-to-audio', model=model, device=torch_device_for_tts(compute, devices), trust_remote_code=False)
        _TTS_CACHE[pipeline_key] = audio_pipeline
    result = audio_pipeline(request['text'])
    return {'text': request['text'], 'audio': encode_audio(result['audio'], result['sampling_rate']), 'voices': []}


async def translate_public_index_image(provider, content):
    from .translation.network import _post_json

    payload = {'model': provider.model, 'messages': [{'role': 'user', 'content': content}], 'max_tokens': provider.max_output_tokens,
        'chat_template_kwargs': {'enable_thinking': False}}
    response = await asyncio.to_thread(_post_json, provider.endpoint + '/chat/completions', payload, provider._headers())
    return response['choices'][0]['message']['content']


def index_image_content(image, text, source, target, instructions=''):
    from .translation.index_translate import _compose, prompt_header

    prompt = _compose(prompt_header(source, target, constrained=bool(instructions)), text, instructions)
    return [{'type': 'text', 'text': prompt}, {'type': 'image_url', 'image_url': {'url': image}}]


async def translate_image(runtime, request):
    from .translation.index_translate import IndexTranslateTransformersProvider, IndexTranslatePublicProvider

    image = request['image']
    content = index_image_content(image, request.get('text', ''), request['source'], request['target'], request.get('featurePrompt', ''))
    provider = runtime.translation_provider
    if isinstance(provider, IndexTranslatePublicProvider):
        return await translate_public_index_image(provider, content)
    if isinstance(provider, IndexTranslateTransformersProvider):
        from PIL import Image
        import torch
        def run():
            inference = provider.runtime
            inference.load()
            bundle = inference._bundle
            photo = Image.open(io.BytesIO(base64.b64decode(image.split(',', 1)[-1]))).convert('RGB')
            messages = [{'role': 'user', 'content': [{'type': 'image', 'image': photo}, content[0]]}]
            inputs = bundle.tokenizer.apply_chat_template(messages, tokenize=True, add_generation_prompt=True,
                enable_thinking=False, return_tensors='pt', return_dict=True).to(inference.device)
            input_count = inputs['input_ids'].shape[1]
            context_limit = min(inference.context_size,
                getattr(bundle.model.config, 'max_position_embeddings', inference.context_size))
            output_tokens = min(inference.max_new_tokens or context_limit, context_limit - input_count)
            if output_tokens < 1:
                raise ValueError('Image and prompt exceed the selected translation model context')
            with torch.inference_mode():
                output = bundle.model.generate(**inputs, max_new_tokens=output_tokens, do_sample=False)
            if output.shape[1] - input_count >= output_tokens:
                raise ValueError('Image translation reached the selected model output limit')
            return bundle.tokenizer.batch_decode(output[:, input_count:], skip_special_tokens=True)[0]
        return await asyncio.to_thread(run)
    if not request.get('resourceId'):
        raise ValueError('The selected translation provider does not support image translation')
    projector = runtime.llama_manager.mmproj_path
    if projector is None:
        model_dir = runtime.resources.model_path(request['resourceId'])
        weight_path = runtime.resources.translation_gguf_path(request['resourceId'])
        projector = find_vision_projector(model_dir, weight_path.name)
    if projector is None:
        raise ValueError('当前本地 Index-Translate 模型缺少视觉投影文件（mmproj）。请在模型管理页补充下载该文件后重试。')
    options = {'timeout_s': None} if request.get('managedMt') else {}
    if runtime.llama_manager.mmproj_path != projector:
        runtime.llama_manager.mmproj_path = projector
        await runtime.llama_manager.stop()
        await runtime.llama_manager.start(**options)
    return await asyncio.to_thread(
        runtime.llama_manager.chat_sync, [{'role': 'user', 'content': content}], **options,
    )


def create_runtime():
    from .runtime import EngineRuntime

    # The caption process owns this shared status file even though models run in a separate process.
    class LocalCallRuntime(EngineRuntime):
        gateway_device = None
        loaded_key = None

        async def _probe_compute_inventory(self, *, refresh: bool = False):
            devices, notes, version = await super()._probe_compute_inventory(refresh=refresh)
            if self.gateway_device is not None:
                devices = [device for device in devices if device.id in ("cpu", self.gateway_device)]
            return devices, notes, version

        def _write_engine_status(self):
            pass

        def _remove_engine_status(self):
            pass

    return LocalCallRuntime(Path(os.environ['NOLA_TRANSLATOR_MODEL_DIR']), lambda _event: None)


async def _start_qwen_server(runtime, model_id: str, compute, *, managed: bool = False) -> None:
    from .compute import choose_devices, model_memory_mb

    manager = runtime.llama_manager
    key = (model_id, compute.model_dump_json())
    if (getattr(runtime, '_local_call_language_model', None) != key or
            manager.model_alias != model_id or manager.mmproj_path is not None):
        weights = runtime.resources.translation_gguf_path(model_id)
        devices, _, _ = await runtime._probe_compute_inventory()
        options = compute.model_copy(update={"recognitionDevice": "cpu"})
        _, device, _ = choose_devices(devices, options, 0, model_memory_mb(weights, "llama.cpp", options), "llama.cpp")
        changed = manager.switch_gguf(weights)
        if manager.mmproj_path is not None:
            if not changed:
                await manager.stop()
            manager.mmproj_path = None
        manager.chat_template = None
        manager.model_alias = model_id
        manager.configure_compute(device, compute)
        runtime._local_call_language_model = key
    if managed:
        await manager.start(timeout_s=None)
    else:
        await manager.start()


async def prepare_llama_tts(runtime, model_id: str, compute) -> None:
    from .compute import choose_devices, model_memory_mb

    manager = runtime.llama_manager
    weights = runtime.resources.translation_gguf_path(model_id)
    projector = runtime.resources.audio_projector_path(model_id)
    key = (model_id, compute.model_dump_json())
    changed = manager.switch_gguf(weights)
    projector_changed = manager.mmproj_path != projector
    alias_changed = manager.model_alias != model_id
    if projector_changed or alias_changed or manager.chat_template is not None:
        if not changed:
            await manager.stop()
        manager.mmproj_path = projector
        manager.model_alias = model_id
        manager.chat_template = None
    if getattr(runtime, '_local_call_tts_key', None) != key or changed or projector_changed:
        devices, _, _ = await runtime._probe_compute_inventory()
        options = compute.model_copy(update={"translationDevice": "cpu"})
        recognition, _, _ = choose_devices(
            devices, options,
            model_memory_mb(runtime.resources.model_path(model_id), "llama-asr", options), 0, None,
            recognition_adapter="llama-asr",
        )
        manager.configure_compute(recognition, compute)
    try:
        await manager.start(timeout_s=120)
        await asyncio.to_thread(manager.require_output_modality_sync, 'audio')
    except Exception:
        await manager.stop()
        raise
    runtime._local_call_tts_key = key


async def _run_asr(request, transcribe, samples, language):
    from .recognition.base import hotwords

    token = hotwords.set(request.get('hotwords', []))
    try:
        return await asyncio.to_thread(transcribe, samples, language=None if language == 'auto' else language)
    finally:
        hotwords.reset(token)


async def infer(request, runtime, *, prepare_only=False):
    from .protocol import PrewarmConfig, PrewarmModelsCommand

    if request['kind'] == 'batch':
        return {'results': await infer_batch(request['requests'], runtime)}
    config = PrewarmConfig.model_validate(request['config'])
    if request.get('max_concurrency', 1) > 1:
        runtime.llama_manager.configure_parallel(request['max_concurrency'])
    # A gateway worker may fall back to CPU, but may only allocate on its reserved GPU.
    runtime.gateway_device = request.get('gatewayDevice')
    runtime._local_call_asr_concurrency = request.get('max_concurrency', 1)
    command = PrewarmModelsCommand(protocolVersion=1, requestId='direct', type='prewarmModels', config=config)
    kind, resource_id = request['kind'], request.get('resourceId')
    contextual = kind == 'mt' and 'history' in request and not request.get('image')
    key = (kind, resource_id, config.recognitionModelId, config.translationModelId, contextual,
           config.compute.model_dump_json(), runtime.gateway_device)
    ready = bool(resource_id and getattr(runtime, 'loaded_key', None) == key)
    if ready and kind == 'asr':
        recognizer = runtime._active_recognition_runtime
        ready = runtime.active_model_id == resource_id and recognizer is not None and getattr(recognizer, 'loaded', True)
    elif ready and kind == 'mt':
        provider = runtime.translation_provider
        manager = getattr(provider, 'manager', None)
        ready = manager.ready if manager is not None else getattr(getattr(provider, 'runtime', None), 'loaded', True)
    elif kind == 'tts':
        prefix = _tts_key(resource_id, config.compute)
        ready = (ready and runtime.llama_manager.ready) or any(k[:len(prefix)] == prefix for k in _TTS_CACHE)
    elif ready:
        ready = runtime.llama_manager.ready
    if not ready:
        runtime.loaded_key = None
    if request['kind'] == 'llm':
        from .models.qwen35_catalog import QWEN35_SPECS
        model_id = request.get('resourceId')
        if model_id not in {spec.model_id for spec in QWEN35_SPECS}:
            raise ValueError('Selected resource is not a supported local language model')
        if not ready:
            record = runtime.resources.record(model_id)
            if not record.installed or record.kind != 'translationModel' or config.translationModelId != model_id:
                raise ValueError('Selected language model is not installed')
            await _start_qwen_server(runtime, model_id, config.compute)
            runtime.loaded_key = key
        return {'text': '', 'endpoint': runtime.llama_manager.api_base_url,
                'contextWindow': config.compute.contextSize}
    if resource_id and not ready:
        from .resources import INDEX_TRANSLATE_RESOURCE_IDS
        record = runtime.resources.record(request['resourceId'])
        expected = {'asr': 'recognitionModel', 'mt': 'translationModel', 'tts': 'ttsModel'}.get(request['kind'])
        legacy_text_model = (expected == 'translationModel' and not request.get('image') and
            request['resourceId'] in INDEX_TRANSLATE_RESOURCE_IDS and
            runtime.resources.translation_gguf_path(request['resourceId']).is_file())
        if expected is None:
            raise ValueError('Unsupported inference task')
        if (not record.installed and not legacy_text_model) or record.kind != expected:
            raise ValueError('Selected model is not installed or has the wrong task type')
    if request['kind'] == 'tts':
        model_id = request['resourceId']
        if not ready and (runtime.resources.adapter_for(model_id) == 'llama.cpp' or '-llama-' in model_id):
            await prepare_llama_tts(runtime, model_id, config.compute)
            runtime.loaded_key = key
        if prepare_only:
            return None
        return await asyncio.to_thread(synthesize, runtime.resources, request, config.compute, runtime.llama_manager)
    if request['kind'] == 'mt':
        from .models.qwen35_catalog import QWEN35_SPECS

        model_id = config.translationModelId
        if (
            contextual
            and model_id == request.get('resourceId')
            and any(spec.model_id == model_id for spec in QWEN35_SPECS)
        ):
            from contextlib import aclosing
            from .translation.network import LocalQwenTranslationProvider

            managed = bool(request.get('managedMt'))
            context, output = config.compute.translation_limits("llama")
            if not ready:
                await _start_qwen_server(runtime, model_id, config.compute.model_copy(update={"contextSize": context}), managed=managed)
                runtime.loaded_key = key
            if prepare_only:
                return None
            async with aclosing(LocalQwenTranslationProvider(
                endpoint=runtime.llama_manager.api_base_url,
                model=model_id,
                context_window=context,
                max_output_tokens=64 if request.get('warmup') else output,
                history=request['history'],
                managed=managed,
            )) as provider:
                translated = await translate_with_glossary(provider, request)
            return {'text': translated.text}
    if not ready:
        await runtime._configure_device_plan(command)
    if request['kind'] == 'mt':
        if not ready:
            runtime._configure_translation(command)
            await runtime._ensure_translation_server(command, managed=bool(request.get('managedMt')))
            runtime.loaded_key = key
        if prepare_only:
            return None
        if request.get('image') and request.get('glossary'):
            raise ValueError('glossaryUnsupported')
        text = await translate_image(runtime, request) if request.get('image') else (
            await translate_with_glossary(runtime.translation_provider, request)).text
        return {'text': text}
    samples = decode_audio(request['audio'])
    if config.recognitionProvider == 'local':
        if not ready:
            await runtime._create_recognizer(command)
        manager = getattr(runtime._recognition_runtime(), 'manager', None)
        if manager is not None:
            manager.configure_parallel(runtime._local_call_asr_concurrency)
            if not manager.ready:
                await manager.start()
        runtime.loaded_key = key
        if prepare_only:
            return None
        text, language = await _run_asr(request, runtime._recognition_runtime().transcribe, samples, config.sourceLanguage)
        return {'text': text, 'language': language}
    from .recognition.base import create_cloud_recognizer
    from .recognition.aliyun import AliyunRecognizer
    from .audio.resample import AudioFrame
    recognizer = create_cloud_recognizer(config) if config.recognitionProvider in ('minimax', 'deepseek') else AliyunRecognizer(config)
    updates = {}
    async def collect(update):
        updates[update.segment_id] = update
    recognizer.on_update = collect
    try:
        await recognizer.start()
        for offset in range(0, samples.size, 320):
            for update in await recognizer.accept(AudioFrame(samples[offset:offset + 320], offset / 16)):
                await collect(update)
        for update in await recognizer.flush(samples.size / 16):
            await collect(update)
        return {'text': ' '.join(update.source_text for update in sorted(updates.values(), key=lambda item: item.started_at_ms))}
    finally:
        await recognizer.close()


async def translate_with_glossary(provider, request):
    from .backend.glossary import GlossaryTerm, active_glossary, feature_prompt, local_prompt_budget
    from .translation.hymt2 import HyMt2TranslationProvider
    from .translation.index_translate import IndexTranslateLocalProvider
    from .translation.network import _BudgetedChatProvider

    terms = [GlossaryTerm.model_validate(term) for term in request.get('glossary', [])]
    supported = isinstance(provider, _BudgetedChatProvider) or getattr(provider, 'name', '') in (
        'hymt2', 'hymt3', 'index-translate-local', 'index-translate-transformers', 'transformers-causal', 'onnx-causal',
    )
    if terms and not supported:
        raise ValueError('glossaryUnsupported')
    instructions = request.get('featurePrompt', '') if supported else ''
    if terms and 'featurePrompt' not in request:
        runtime = getattr(provider, 'runtime', None)
        compute = getattr(getattr(provider, 'manager', None), '_compute', None)
        budget = None
        if isinstance(provider, _BudgetedChatProvider):
            budget = provider.feature_prompt_budget(request['text'], request['source'], request['target'])
        elif compute is not None:
            budget = local_prompt_budget(request['text'], *compute.translation_limits('llama'))
        elif getattr(runtime, 'context_size', None):
            model = getattr(getattr(runtime, '_bundle', None), 'model', None)
            limit = getattr(getattr(model, 'config', None), 'max_position_embeddings', None)
            window = min(runtime.context_size, limit) if limit else runtime.context_size
            budget = local_prompt_budget(request['text'], window, getattr(runtime, 'max_new_tokens', None))
        style = 'chat' if isinstance(provider, _BudgetedChatProvider) else (
            'index' if getattr(provider, 'name', '').startswith('index-translate') else 'hy')
        instructions = feature_prompt({}, request['source'], request['target'], terms, style=style, budget=budget)
    token = active_glossary.set(instructions)
    try:
        options = {}
        if request.get('managedMt') and isinstance(provider, (HyMt2TranslationProvider, IndexTranslateLocalProvider)):
            options['timeout_s'] = None
            if request.get('warmup'):
                options['max_tokens'] = 64
        result = await provider.translate(request['text'], request['source'], request['target'], **options)
        return result
    finally:
        active_glossary.reset(token)


async def infer_batch(requests, runtime):
    if not isinstance(requests, list) or not 1 <= len(requests) <= 5 or not all(isinstance(item, dict) for item in requests):
        raise ValueError('Invalid inference batch')
    first = requests[0]
    if first.get('kind') not in ('asr', 'mt', 'tts'):
        raise ValueError('Unsupported batch operation')
    for request in requests:
        if any(request.get(key) != first.get(key) for key in ('kind', 'config', 'resourceId', 'gatewayDevice', 'source', 'target', 'hotwords')):
            raise ValueError('Batch requests must share a model and language pair')
        if request.get('inspect'):
            raise ValueError('Voice inspection cannot be batched')
        if request['kind'] in ('mt', 'tts') and (not isinstance(request.get('text'), str) or not request['text'].strip() or len(request['text']) > 64000):
            raise ValueError('Invalid batch text')
    if first['kind'] == 'tts':
        from .protocol import PrewarmConfig
        config = PrewarmConfig.model_validate(first['config'])
        await infer(first, runtime, prepare_only=True)
        return await asyncio.to_thread(synthesize_batch, runtime.resources, requests, config.compute, runtime.llama_manager)
    await infer(first, runtime, prepare_only=True)
    if first['kind'] == 'asr':
        recognizer = runtime._recognition_runtime()
        batch = getattr(recognizer, 'transcribe_batch', None)
        if batch is not None:
            samples = [decode_audio(item['audio']) for item in requests]
            language = first['config'].get('sourceLanguage')
            results = await _run_asr(first, batch, samples, language)
            if len(results) != len(requests):
                raise ValueError('ASR batch result count mismatch')
            return [{'text': text, 'language': language} for text, language in results]
    elif (not any(item.get('image') or 'history' in item or item.get('glossary') for item in requests)
          and all(item.get('featurePrompt') == first.get('featurePrompt') for item in requests)):
        from .backend.glossary import active_glossary
        from .translation.hymt2 import HyMt2TranslationProvider
        from .translation.index_translate import IndexTranslateLocalProvider

        batch = getattr(runtime.translation_provider, 'translate_batch', None)
        if batch is not None:
            options = {'timeout_s': None} if first.get('managedMt') and isinstance(
                runtime.translation_provider, (HyMt2TranslationProvider, IndexTranslateLocalProvider)) else {}
            token = active_glossary.set(first.get('featurePrompt') or '')
            try:
                results = await batch([item['text'] for item in requests], first['source'], first['target'], **options)
            finally:
                active_glossary.reset(token)
            if len(results) != len(requests):
                raise ValueError('Translation batch result count mismatch')
            return [{'text': result.text} for result in results]
    if first['kind'] == 'mt' and 'history' in first:
        return await asyncio.gather(*(infer(item, runtime) for item in requests))
    return [await infer(item, runtime) for item in requests]


def synthesize_batch(resources, requests, compute, llama_manager=None):
    if any(request.get('conditioning') or request.get('target') or request.get('language') for request in requests):
        return [synthesize(resources, request, compute, llama_manager) for request in requests]
    model_id = requests[0].get('resourceId')
    cache_key = _tts_key(model_id, compute)
    config = _TTS_CACHE.get((*cache_key, 'config'), {})
    if config.get('model_type') != 'qwen3_tts':
        return [synthesize(resources, request, compute, llama_manager) for request in requests]
    voices = synthesize(resources, {**requests[0], 'inspect': True}, compute, llama_manager)['voices']
    model = _TTS_CACHE[cache_key]
    speakers = [request.get('voice') or (voices[0] if voices else None) for request in requests]
    wavs, rate = generate_qwen3_tts(model, config.get('tts_model_type'), [request['text'] for request in requests], speakers)
    if len(wavs) != len(requests):
        raise ValueError('TTS batch result count mismatch')
    return [{'text': request['text'], 'audio': encode_audio(audio, rate), 'voices': voices} for request, audio in zip(requests, wavs)]


def main():
    protocol = sys.stdout
    sys.stdout = sys.stderr
    async def serve():
        runtime = create_runtime()
        try:
            for line in sys.stdin:
                if len(line) > 40000000:
                    break
                request = None
                try:
                    request = json.loads(line)
                    result = await infer(request, runtime)
                    result = {'id': request.get('id'), **result}
                except Exception as error:
                    from .debug_log import log_exception
                    log_exception('engine', 'local-call.failed', error,
                        requestId=request.get('id') if isinstance(request, dict) else None,
                        correlationId=request.get('correlationId') if isinstance(request, dict) else None,
                        taskId=request.get('taskId') if isinstance(request, dict) else None,
                        correlationIds=[item.get('correlationId') for item in request.get('requests', []) if isinstance(item, dict)]
                            if isinstance(request, dict) and isinstance(request.get('requests'), list) else None,
                        kind=request.get('kind') if isinstance(request, dict) else None)
                    message = str(error)
                    prefix = f'{type(error).__name__}: '
                    while message.startswith(prefix):
                        message = message[len(prefix):]
                    result = {'id': request.get('id') if isinstance(request, dict) else None,
                        'error': f'{prefix}{message}'[:2000]}
                print(json.dumps(result, ensure_ascii=True), file=protocol, flush=True)
        finally:
            await runtime.close()
    asyncio.run(serve())


if __name__ == '__main__':
    main()
