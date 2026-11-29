from types import SimpleNamespace

from nola_translator_engine import compute
from nola_translator_engine.compute import ComputeDevice, ComputeOptions, choose_devices, model_memory_mb


def test_cpu_inventory_reports_system_memory(monkeypatch):
    monkeypatch.setattr(compute, '_system_memory_mb', lambda: (32768, 24576))

    cpu = compute._cpu_device()

    assert cpu.totalMemoryMb == 32768
    assert cpu.freeMemoryMb == 24576


def test_compressed_transformers_memory_accounts_for_dense_expansion():
    weight = SimpleNamespace(
        is_file=lambda: True,
        suffix='.safetensors',
        stat=lambda: SimpleNamespace(st_size=300 * 2**20),
    )
    def model_path(name):
        return SimpleNamespace(name=name, is_file=lambda: False, rglob=lambda _: [weight])
    options = ComputeOptions()

    assert model_memory_mb(model_path('hy-mt3-1.8b-fp8'), 'transformers-causal', options) == 1624
    assert model_memory_mb(model_path('custom-fp8.safetensors'), 'transformers-causal', options) == 1624
    assert model_memory_mb(model_path('index-translate-2b-fp8'), 'index-translate-transformers', options) == 1624
    assert model_memory_mb(model_path('index-translate-2b-fp4'), 'index-translate-transformers', options) == 2224
    assert model_memory_mb(model_path('hy-mt3-1.8b-bf16'), 'transformers-causal', options) == 1324
    assert model_memory_mb(model_path('hy-mt3-1.8b-fp8'), 'llama.cpp', options) == 1324


def test_split_gguf_memory_sums_every_shard_from_first_path():
    sizes = {
        f'model-{index:05d}-of-00003.gguf': 100 * 2**20
        for index in range(1, 4)
    }

    class ShardPath:
        def __init__(self, name):
            self.name = name
            self.suffix = '.gguf'

        def is_file(self):
            return self.name in sizes

        def with_name(self, name):
            return ShardPath(name)

        def stat(self):
            return SimpleNamespace(st_size=sizes[self.name])

    first = ShardPath('model-00001-of-00003.gguf')
    assert model_memory_mb(first, 'llama.cpp', ComputeOptions()) == 1324


def test_crisp_gguf_memory_ignores_pytorch_precision():
    weight = SimpleNamespace(
        is_file=lambda: True,
        suffix='.gguf',
        stat=lambda: SimpleNamespace(st_size=300 * 2**20),
    )
    path = SimpleNamespace(name='madlad400-3b-mt-crisp-q4-k', is_file=lambda: False, rglob=lambda _: [weight])

    assert model_memory_mb(path, 'crisp-mt', ComputeOptions(precision='fp32')) == 1324


def test_crisp_mt_device_candidates_are_cuda_or_cpu_only():
    cpu = ComputeDevice('cpu', 'CPU', 'cpu', torchDevice='cpu', recognition=True, translation=True)
    cuda = ComputeDevice('cuda', 'CUDA', 'cuda', torchDevice='cuda:0', recognition=True, translation=True,
                         totalMemoryMb=8192, freeMemoryMb=8192, score=100)
    vulkan = ComputeDevice('vulkan', 'Vulkan', 'vulkan', torchDevice='vulkan', recognition=True, translation=True,
                           totalMemoryMb=8192, freeMemoryMb=8192, score=200)

    _, accelerated, _ = choose_devices(
        [cpu, cuda, vulkan], ComputeOptions(), 0, 1024, 'crisp-mt-cuda',
    )
    _, fallback, _ = choose_devices(
        [cpu, cuda, vulkan], ComputeOptions(), 0, 1024, 'crisp-mt-cpu',
    )

    assert accelerated is cuda
    assert fallback is cpu


def test_sherpa_onnx_memory_is_counted_and_device_is_always_cpu():
    weight = SimpleNamespace(
        is_file=lambda: True,
        suffix='.onnx',
        stat=lambda: SimpleNamespace(st_size=900 * 2**20),
    )
    path = SimpleNamespace(name='qwen3-asr-0.6b-onnx-int8', is_file=lambda: False, rglob=lambda _: [weight])
    assert model_memory_mb(path, 'sherpa-onnx', ComputeOptions(precision='fp32')) == 1924

    cpu = ComputeDevice('cpu', 'CPU', 'cpu', torchDevice='cpu', recognition=True, translation=True)
    gpu = ComputeDevice('gpu', 'GPU', 'cuda', torchDevice='cuda:0', recognition=True, translation=True, score=100)
    recognition, _, _ = choose_devices(
        [cpu, gpu], ComputeOptions(recognitionEngine='sherpa', recognitionDevice='gpu'),
        1924, 0, None, 'sherpa-onnx',
    )
    assert recognition is cpu


def test_preferred_gpu_with_insufficient_memory_retries_automatic_assignment():
    cpu = ComputeDevice('cpu', 'CPU', 'cpu', torchDevice='cpu', recognition=True, translation=True)
    preferred = ComputeDevice('first', 'First GPU', 'cuda', torchDevice='cuda:0',
                              recognition=True, translation=True, totalMemoryMb=4096,
                              freeMemoryMb=100, score=100)
    available = ComputeDevice('second', 'Second GPU', 'cuda', torchDevice='cuda:1',
                              recognition=True, translation=True, totalMemoryMb=8192,
                              freeMemoryMb=7000, score=90)

    recognition, translation, reasons = choose_devices(
        [cpu, preferred, available], ComputeOptions(recognitionDevice='first'),
        1000, 1000, 'torch', 'qwen3-asr')

    assert recognition is available
    assert translation is available
    assert any('自动分配' in reason for reason in reasons)


def test_missing_preferred_gpu_retries_automatic_assignment():
    cpu = ComputeDevice('cpu', 'CPU', 'cpu', torchDevice='cpu', recognition=True, translation=True)
    gpu = ComputeDevice('gpu', 'Available GPU', 'cuda', torchDevice='cuda:0',
                        recognition=True, translation=True, score=100)

    recognition, translation, reasons = choose_devices(
        [cpu, gpu], ComputeOptions(recognitionDevice='missing'),
        256, 256, 'torch', 'qwen3-asr')

    assert recognition is gpu
    assert translation is gpu
    assert any('自动分配' in reason for reason in reasons)
