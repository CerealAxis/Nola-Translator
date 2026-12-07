---
description: "モデルと CPU・GPU に合った PyTorch、llama.cpp、CrispASR、ONNX Runtime を選んで導入します。"
---

# 推論エンジン

**モデル管理** でモデルが使うエンジンを確認し、パソコンに合うパッケージを選びます。

## エンジン一覧

### PyTorch {#pytorch}

PyTorch と表示されたモデルを実行します。

| 用途 | モデルの例 |
| --- | --- |
| 文字起こし | Qwen3-ASR HF、SenseVoiceSmall（PyTorch 版） |
| 翻訳 | HY-MT3、Index-Translate（PyTorch 版） |
| 音声合成 | Qwen3-TTS（PyTorch 版） |

### llama.cpp

llama.cpp と表示された GGUF を動かします。翻訳用の HY-MT3 や Index-Translate、対話用の Qwen3.5、音声認識用の Qwen3-ASR などがあります。

### CrispASR

CrispASR と表示された音声モデルを動かします。SenseVoiceSmall、Fun-ASR Nano、Qwen3-ASR は文字起こしに、Kokoro や Qwen3-TTS は音声合成に使えます。

### ONNX Runtime

ONNX 版の PP-OCRv5 Mobile、Manga OCR、RT-DETR v2、Kokoro、Piper、HY-MT3 1.8B などを動かします。

## バージョン選択 {#versions}

| ハードウェア | PyTorch | llama.cpp | CrispASR | ONNX Runtime |
| --- | --- | --- | --- | --- |
| NVIDIA GPU | CUDA | CUDA, Vulkan | CUDA 12, Vulkan | DirectML, CUDA / TensorRT |
| AMD GPU | 非推奨 | Vulkan, ROCm | Vulkan | DirectML |
| Intel GPU | Intel XPU | Vulkan, SYCL, OpenVINO | Vulkan | DirectML, OpenVINO |
| CPU | CPU | CPU | CPU | CPU |

## エンジンの導入

<div class="doc-steps">

1. **設定を開く**

   **設定 → パフォーマンス → 推論エンジン** でモデルに対応するエンジンを開きます。

2. **バージョンを選ぶ**

   実行バックエンドと、お使いの機器に合うパッケージを選びます。

3. **インストール**

   **インストール** を押します。完了後は計算デバイスで認識と翻訳に使う機器を選べます。**ゲートウェイ** でモデルを起動し、使う機能に戻ります。

</div>

![パフォーマンス設定の llama.cpp バックエンドとバージョン](/docs-image/ja/getting-started/environment/runtime-backend-version.jpg)

スクリーンショットは簡体字中国語の画面です。
