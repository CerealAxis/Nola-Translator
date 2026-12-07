---
description: "Choose PyTorch, llama.cpp, CrispASR, or ONNX Runtime based on the model and your CPU or GPU."
---

# Inference Engines

In **Models**, check which engine the model uses. Then choose an installation package for your hardware.

## Engines

### PyTorch {#pytorch}

Run models marked PyTorch.

| Task | Model examples |
| --- | --- |
| Transcription | Qwen3-ASR HF, SenseVoiceSmall (PyTorch) |
| Translation | HY-MT3, Index-Translate (PyTorch) |
| Speech synthesis | Qwen3-TTS (PyTorch) |

### llama.cpp

Run GGUF models marked llama.cpp, including HY-MT3 and Index-Translate for translation, Qwen3.5 for chat, and selected speech models such as Qwen3-ASR.

### CrispASR

Run speech models marked CrispASR. SenseVoiceSmall, Fun-ASR Nano, and Qwen3-ASR can transcribe speech. Kokoro and Qwen3-TTS can synthesize speech.

### ONNX Runtime

Run ONNX builds, including PP-OCRv5 Mobile, Manga OCR, RT-DETR v2, Kokoro, Piper, and HY-MT3 1.8B.

## Select a Build {#versions}

| Hardware | PyTorch | llama.cpp | CrispASR | ONNX Runtime |
| --- | --- | --- | --- | --- |
| NVIDIA GPU | CUDA | CUDA, Vulkan | CUDA 12, Vulkan | DirectML, CUDA / TensorRT |
| AMD GPU | Not recommended | Vulkan, ROCm | Vulkan | DirectML |
| Intel GPU | Intel XPU | Vulkan, SYCL, OpenVINO | Vulkan | DirectML, OpenVINO |
| CPU | CPU | CPU | CPU | CPU |

## Install an Engine

<div class="doc-steps">

1. **Open the settings**

   Go to **Settings → Performance → Inference Engines** and select the engine used by your model.

2. **Choose a build**

   Select a **Backend** and the version for your hardware.

3. **Install**

   Click **Install**. Choose your recognition and translation devices under **Compute Devices**. Start the model in **Model Gateway** and return to your translation feature.

</div>

![llama.cpp backend and version in Performance settings](/docs-image/en/getting-started/environment/runtime-backend-version.jpg)

Screenshots show the Simplified Chinese interface.
