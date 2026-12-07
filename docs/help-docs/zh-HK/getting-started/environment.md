---
description: "按模型及顯示卡或 CPU 選擇、安裝 PyTorch、llama.cpp、CrispASR 或 ONNX Runtime。"
---

# 推理引擎

推理引擎用來運行本地模型。在 **模型管理** 裏看模型版本標註的載入器，再按電腦硬件選安裝包。

## 載入器

### PyTorch {#pytorch}

運行 Nola 裏標為 **PyTorch** 的模型。可以用來轉寫語音、翻譯文字、生成譯音。

| 用來做什麼 | 模型示例 |
| --- | --- |
| 轉寫 | Qwen3-ASR HF、SenseVoiceSmall 的 PyTorch 版 |
| 翻譯 | HY-MT3、Index-Translate 的 PyTorch 版 |
| 譯音 | Qwen3-TTS 的 PyTorch 版 |

### llama.cpp

運行 Nola 裏標為 **llama.cpp** 的 GGUF 模型。可用於本地翻譯和對話，也支持部分語音模型，例如 HY-MT3 和 Index-Translate 的 GGUF 版、Qwen3.5 的 GGUF 版，以及 llama.cpp 版 Qwen3-ASR。

### CrispASR

運行標為 **CrispASR** 的語音模型。比如 SenseVoiceSmall、Fun-ASR Nano 和 Qwen3-ASR 的 CrispASR 版用來轉寫；Kokoro、Qwen3-TTS 的 CrispASR 版用來生成譯音。

### ONNX Runtime

運行標為 **ONNX** 的模型。常見的有 PP-OCRv5 Mobile、Manga OCR、RT-DETR v2、ONNX 版 Kokoro 和 Piper，以及 HY-MT3 1.8B ONNX 版。

## 版本選擇 {#versions}

| 硬件 | PyTorch | llama.cpp | CrispASR | ONNX Runtime |
| --- | --- | --- | --- | --- |
| NVIDIA 顯卡 | CUDA | CUDA、Vulkan | CUDA 12、Vulkan | DirectML、CUDA / TensorRT |
| AMD 顯卡 | 不推薦 | Vulkan、ROCm | Vulkan | DirectML |
| Intel 顯卡 | Intel XPU | Vulkan、SYCL、OpenVINO | Vulkan | DirectML、OpenVINO |
| CPU | CPU | CPU | CPU | CPU |

## 安裝引擎

<div class="doc-steps">

1. **打開推理引擎**

   進入 **設定 → 性能 → 推理引擎**，打開模型對應的載入器。

2. **選擇版本**

   在 **執行後端** 選 CPU、CUDA 或其他適合你電腦的選項，再在 **選擇版本** 選安裝包。

3. **開始安裝**

   點 **安裝**。裝好後，可以在 **計算設備** 選擇識別和翻譯使用的設備。在 **模型閘道** 啟動模型後，回到要用的翻譯功能。

</div>

![性能設定中的 llama.cpp 執行後端和版本](/docs-image/zh-HK/getting-started/environment/runtime-backend-version.jpg)

截圖顯示簡體中文介面。
