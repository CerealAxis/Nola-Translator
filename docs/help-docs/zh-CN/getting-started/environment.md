---
description: "了解各加载器支持的模型，按显卡或 CPU 选择并安装 PyTorch、llama.cpp、CrispASR 或 ONNX Runtime。"
---

# 推理引擎

推理引擎用来运行本地模型。在 **模型管理** 里看模型版本标注的加载器，再按电脑硬件选安装包。

## 加载器

### PyTorch {#pytorch}

运行 Nola 里标为 **PyTorch** 的模型。可以用来转写语音、翻译文字、生成译音。

| 用来做什么 | 模型示例 |
| --- | --- |
| 转写 | Qwen3-ASR HF、SenseVoiceSmall 的 PyTorch 版 |
| 翻译 | HY-MT3、Index-Translate 的 PyTorch 版 |
| 译音 | Qwen3-TTS 的 PyTorch 版 |

### llama.cpp

运行 Nola 里标为 **llama.cpp** 的 GGUF 模型。可用于本地翻译和对话，也支持部分语音模型，例如 HY-MT3 和 Index-Translate 的 GGUF 版、Qwen3.5 的 GGUF 版，以及 llama.cpp 版 Qwen3-ASR。

### CrispASR

运行标为 **CrispASR** 的语音模型。比如 SenseVoiceSmall、Fun-ASR Nano 和 Qwen3-ASR 的 CrispASR 版用来转写；Kokoro、Qwen3-TTS 的 CrispASR 版用来生成译音。

### ONNX Runtime

运行标为 **ONNX** 的模型。常见的有 PP-OCRv5 Mobile、Manga OCR、RT-DETR v2、ONNX 版 Kokoro 和 Piper，以及 HY-MT3 1.8B ONNX 版。

## 版本选择

| 硬件 | PyTorch | llama.cpp | CrispASR | ONNX Runtime |
| --- | --- | --- | --- | --- |
| NVIDIA 显卡 | CUDA | CUDA、Vulkan | CUDA 12、Vulkan | DirectML、CUDA / TensorRT |
| AMD 显卡 | 不推荐 | Vulkan、ROCm | Vulkan | DirectML |
| Intel 显卡 | Intel XPU | Vulkan、SYCL、OpenVINO | Vulkan | DirectML、OpenVINO |
| CPU | CPU | CPU | CPU | CPU |

## 安装引擎

<div class="doc-steps">

1. **打开推理引擎**

   进入 **设置 → 性能 → 推理引擎**，打开模型对应的加载器。

2. **选择版本**

   在 **执行后端** 选 CPU、CUDA 或其他适合你电脑的选项，再在 **选择版本** 选安装包。

3. **开始安装**

   点 **安装**。装好后，可以在 **计算设备** 选择识别和翻译使用的设备。在 **模型网关** 启动模型后，回到要用的翻译功能。

</div>

![性能设置中的 llama.cpp 执行后端和版本](/docs-image/zh-CN/getting-started/environment/runtime-backend-version.jpg)
