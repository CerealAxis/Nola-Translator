---
description: "对照各功能所需模型，下载并启动本地模型，或添加云端供应商和自定义接口。"
---

# 模型管理

打开 **模型管理 → 模型来源**，按 **模型分类** 找到要用的模型。

## 模型简称

| 类型 | 简称 | 示例 |
| --- | --- | --- |
| 语音识别 | ASR | SenseVoiceSmall、Qwen3-ASR |
| 文本翻译 | MT | HY-MT3、Index-Translate |
| 语音合成 | TTS | Piper、Kokoro |
| 语音同传 | S2S | 阿里云 LiveTranslate |
| 图像文字识别 | OCR | PP-OCRv5 Mobile、Manga OCR |
| 对话 | LLM | Qwen3.5；支持翻译的 LLM 也可用作 MT |
| 漫画检测 | — | RT-DETR v2 |
| 画面修复 | — | LaMa Manga |

## 功能对照 {#by-feature}

### 实时语音

| 功能 | 分步识别 | 直接识别 |
| --- | --- | --- |
| 实时翻译 | ASR + MT + TTS（可选） | S2S |
| 悬浮字幕 | ASR + MT + TTS（可选） | S2S |
| 会议口译 | ASR + MT + TTS | S2S |
| 浏览器实时字幕（桌面端） | ASR + MT | S2S |

### 图像与网页

| 功能 | 所用模型 |
| --- | --- |
| 屏幕翻译 | OCR + MT |
| 游戏翻译 | OCR 模式：OCR + MT；HOOK、Unity 模式：MT |
| 漫画翻译 | 漫画检测 + OCR + MT；按修复方式选画面修复模型 |
| 网页、已有字幕 | 在浏览器扩展里选翻译服务 |

### 工具

| 功能 | 用途 | 所用模型 |
| --- | --- | --- |
| 工作台 | 转写录音 | ASR |
| 工作台 | 翻译文字 | MT，支持翻译的 LLM 也可用作 MT |
| 工作台 | 朗读文字 | TTS |
| 工作台 | 对话问答 | LLM |
| 音色库 | 试听音色 | TTS |
| 模型网关 | 启动模型 | 按使用的能力选择 |

## 本地模型 {#local}

本地模型下载到电脑上，由 Nola 在本机运行。比如想生成双语字幕，可以下载一个 ASR 模型和一个 MT 模型。

<div class="doc-steps">

1. **选分类**

   在 **模型来源** 选择模型分类，点 **新增**，再从 **本地模型** 选一个系列。比如要识别日语音频，可以在 **语音识别** 里选 SenseVoiceSmall。

2. **选版本**

   在弹窗里先选 **运行引擎**，再选模型版本。同一个系列可能有多个引擎可选。比如选 SenseVoiceSmall 的 CrispASR 版，就用 CrispASR 来运行。安装和选择引擎版本见[推理引擎](./environment)。

3. **下载**

   选一个可用的下载源，点 **安装**，在 **下载中心** 查看进度。

4. **启动**

   下载完成后，在 **模型网关** [启动模型](#启动模型)，再到要使用的功能里选择它。

</div>

![本地模型的运行引擎、参数规模、模型和下载源](/docs-image/zh-CN/getting-started/model-management/local-model-download.jpg)

## 云端模型 {#cloud}

云端模型通过在线服务运行。在 **模型来源** 先选用途，再选供应商。同一家供应商的识别、翻译或合成服务可能分别列在不同分类里。

| 模型分类 | 服务举例 |
| --- | --- |
| 对话（LLM） | OpenAI Compatible、DeepSeek、Kimi |
| 语音识别（ASR） | Whisper(API)、MiMo STT(API)、MiniMax、阿里云 |
| 文本翻译（MT） | Google Translate、Microsoft Translator、MyMemory、Index Translate |
| 语音合成（TTS） | Edge TTS、OpenAI TTS(API)、MiMo TTS(API)、MiniMax TTS(API) |
| 语音同传（S2S） | 阿里云 LiveTranslate |

<div class="doc-steps">

1. **选供应商**

   在对应的模型分类里点 **新增**，从 **云端供应商** 选服务。比如想翻译字幕文字，选 **文本翻译 → 新增 → Google Translate**。

2. **填连接**

   在 **连接设置** 填写页面显示的字段。有 **API Key** 一栏时，填供应商提供的密钥。预填的接口地址通常可以直接用。像 Google Translate 这类页面没有密钥栏的服务，可以直接配置模型。

3. **选模型**

   在 **已添加的模型** 查看默认型号。有 **添加模型** 按钮时，可以用它选择或填写型号。对话服务也可以点 **获取模型列表**，从供应商返回的列表里挑选。

4. **保存**

   点 **添加模型来源**，再打开要使用的功能，选择刚配置的模型。

</div>

![云端模型的连接设置和已添加的模型](/docs-image/zh-CN/getting-started/model-management/cloud-source-settings.jpg)

## 自定义接口 {#custom}

<div class="doc-steps">

1. **添加来源**

   进入 **模型来源 → 对话 → 新增**，选 **自定义接口**。

2. **填连接**

   在 **连接设置** 填接口地址和 API Key，按供应商给出的协议选 **API 格式**。例如，服务商提供 Chat Completions 接口，就选 **OpenAI Chat Completions**。

3. **添加模型**

   在 **已添加的模型** 点 **添加模型**，填写服务商提供的模型 ID。到 **工作台** 切换到对话，选刚添加的模型。

</div>

![自定义接口的连接设置与 API 格式](/docs-image/zh-CN/getting-started/model-management/custom-api-settings.jpg)

![添加模型窗口中的模型 ID](/docs-image/zh-CN/getting-started/model-management/custom-model-id.jpg)

## 启动模型

<div class="doc-steps">

1. **选模型**

   打开 **模型网关**，选择这次需要的模型。例如本地双语字幕选 ASR 和 MT。

2. **启动**

   点 **启动**，回到翻译功能里选用刚启动的模型。

</div>

## 漫画修复 {#repair}

在漫画编辑器打开 **修复方式**。选 **LaMa Manga**，就在 **模型管理 → 画面修复** 下载 LaMa Manga。选 **Telea**，就安装 OpenCV。对白框是纯色时，可以选 **纯色填充**。
