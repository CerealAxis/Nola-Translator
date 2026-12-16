"""Import one selected runtime in a fresh interpreter, independently of the live engine."""

import json
import os
import platform
import sys
from importlib.metadata import version
from importlib.util import find_spec
from pathlib import Path


kind, directory = sys.argv[1:]
root = Path(directory)
sys.path.insert(0, directory)
handles = [os.add_dll_directory(str(p)) for p in (root, root / 'Library/bin', root / 'bin')
           if os.name == 'nt' and p.is_dir()]


def torch_info():
    import torch
    try:
        import torchvision
    except (ImportError, RuntimeError, OSError, AttributeError):
        torchvision = None
    xpu = getattr(getattr(torch, 'xpu', None), '_is_compiled', lambda: False)()
    mps = platform.machine() == 'arm64' and sys.platform == 'darwin' and torch.backends.mps.is_built()
    dml = find_spec('torch_directml') is not None
    if dml:
        import torch_directml
    backend = ('directml' if dml else 'rocm' if torch.version.hip else 'cuda' if torch.version.cuda
               else 'xpu' if xpu else 'mps' if mps else 'cpu')
    gpu = False
    if backend != 'cpu':
        try:
            device = torch_directml.device() if dml else 'cuda' if backend == 'rocm' else backend
            gpu = (torch.tensor([2], device=device) * 2).item() == 4
        except Exception:
            pass

    transformers = None
    if find_spec('transformers'):
        import transformers

    def available(name):
        try:
            return hasattr(transformers, name)
        except (ImportError, RuntimeError, OSError):
            return False

    return dict(version=torch.__version__, backend=backend, gpuAvailable=gpu,
                xformersVersion=version('xformers') if find_spec('xformers') else '',
                qwenTtsCompatible=transformers is not None and all(
                    find_spec(m) for m in ['accelerate', 'librosa', 'soundfile',
                                           'transformers.masking_utils', 'transformers.modeling_rope_utils']),
                qwenAsrCompatible=available('Qwen3ASRForConditionalGeneration'),
                vibeVoiceCompatible=available('VibeVoiceAsrForConditionalGeneration'),
                qwen35TextCompatible=available('Qwen3_5ForCausalLM'),
                bitsAndBytesCompatible=find_spec('bitsandbytes') is not None,
                compressedTensorsCompatible=find_spec('compressed_tensors') is not None,
                indexTranslateCompatible=torchvision is not None and available('AutoModelForMultimodalLM'),
                ppOcrCompatible=available('AutoModelForTextRecognition'),
                hyMtDenseCompatible=available('HunYuanDenseV1ForCausalLM'),
                hyV3Compatible=available('HYV3ForCausalLM'))


def onnx_info():
    import numpy as np
    import onnxruntime as ort
    # A single Add(x,x) verifies that each registered provider can actually run a graph.
    model = bytes.fromhex('08093a390a0e0a01780a017812017922034164641205736d6f6b655a0f0a0178'
                          '120a0a08080112040a020801620f0a0179120a0a08080112040a02080142021011')
    names = {'CPUExecutionProvider': 'cpu', 'CUDAExecutionProvider': 'cuda',
             'TensorrtExecutionProvider': 'cuda', 'DmlExecutionProvider': 'directml',
             'OpenVINOExecutionProvider': 'openvino', 'CoreMLExecutionProvider': 'coreml',
             'WebGpuExecutionProvider': 'webgpu', 'WebGPUExecutionProvider': 'webgpu',
             'QNNExecutionProvider': 'qnn'}
    available = [p for p in ort.get_available_providers() if p in names]
    backend = next((names[p] for p in available if names[p] != 'cpu'), 'cpu')
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 1
    opts.enable_mem_pattern = False
    working = []
    for provider in available:
        try:
            session = ort.InferenceSession(model, opts, providers=[provider])
            if provider in session.get_providers() and session.run(None, {'x': np.array([2], np.float32)})[0][0] == 4:
                working.append(provider)
        except Exception:
            continue
    if 'CPUExecutionProvider' not in working:
        raise RuntimeError('ONNX Runtime self-check failed')
    return dict(version=ort.__version__, backend=backend, executionProviders=working,
                gpuAvailable=any(names[p] != 'cpu' for p in working))


def crisp_info():
    import crispasr
    package = root / 'crispasr'
    backend = next((b for b in ('cuda', 'vulkan', 'hip')
                    if (package / b / 'crispasr.dll').is_file()
                    or (package / b / 'crispasr/libcrispasr.so').is_file()), 'cpu')
    if (package / 'libggml-metal.dylib').is_file():
        backend = 'metal'
    return dict(version=version('crispasr'), backend=backend, gpuAvailable=backend != 'cpu',
                crispTranslationCompatible=callable(getattr(crispasr.Session, 'translate_text', None)),
                crispTtsCompatible=callable(getattr(crispasr.Session, 'synthesize', None)))


print(json.dumps({'engine': torch_info, 'onnx': onnx_info, 'crisp': crisp_info}[kind]()))
