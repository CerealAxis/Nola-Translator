---
description: "모델과 CPU 또는 GPU에 맞는 PyTorch, llama.cpp, CrispASR, ONNX Runtime을 고르고 설치하세요."
---

# 추론 엔진

**모델 관리**에서 모델에 표시된 엔진을 확인한 뒤 컴퓨터에 맞는 패키지를 고릅니다.

## 엔진

### PyTorch {#pytorch}

PyTorch로 표시된 모델을 실행합니다.

| 용도 | 모델 예시 |
| --- | --- |
| 받아쓰기 | Qwen3-ASR HF, SenseVoiceSmall(PyTorch) |
| 번역 | HY-MT3, Index-Translate(PyTorch) |
| 음성 합성 | Qwen3-TTS(PyTorch) |

### llama.cpp

llama.cpp로 표시된 GGUF를 실행합니다. 번역용 HY-MT3와 Index-Translate, 대화용 Qwen3.5, 음성 인식용 Qwen3-ASR 등이 있습니다.

### CrispASR

CrispASR로 표시된 음성 모델을 실행합니다. SenseVoiceSmall, Fun-ASR Nano, Qwen3-ASR은 받아쓰기에, Kokoro와 Qwen3-TTS는 음성 합성에 쓸 수 있습니다.

### ONNX Runtime

PP-OCRv5 Mobile, Manga OCR, RT-DETR v2, Kokoro, Piper, HY-MT3 1.8B 등의 ONNX 버전을 실행합니다.

## 버전 선택 {#versions}

| 하드웨어 | PyTorch | llama.cpp | CrispASR | ONNX Runtime |
| --- | --- | --- | --- | --- |
| NVIDIA 그래픽 카드 | CUDA | CUDA, Vulkan | CUDA 12, Vulkan | DirectML, CUDA / TensorRT |
| AMD 그래픽 카드 | 권장하지 않음 | Vulkan, ROCm | Vulkan | DirectML |
| Intel 그래픽 카드 | Intel XPU | Vulkan, SYCL, OpenVINO | Vulkan | DirectML, OpenVINO |
| CPU | CPU | CPU | CPU | CPU |

## 엔진 설치

<div class="doc-steps">

1. **설정 열기**

   **설정 → 성능 → 추론 엔진**에서 모델에 맞는 엔진을 엽니다.

2. **버전 고르기**

   하드웨어에 맞는 실행 백엔드와 버전을 선택합니다.

3. **설치**

   **설치**를 누릅니다. 완료 후 연산 장치에서 인식이나 번역에 사용할 장치를 고릅니다. **모델 게이트웨이**에서 모델을 시작하고 사용할 기능으로 돌아갑니다.

</div>

![성능 설정의 llama.cpp 백엔드 및 버전](/docs-image/ko/getting-started/environment/runtime-backend-version.jpg)

스크린샷에는 중국어 간체 화면이 표시됩니다.
