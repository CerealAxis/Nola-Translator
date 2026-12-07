---
description: "對照各功能所需模型，下載並啟動本機模型，或新增雲端供應商與自訂介面。"
---

# 模型管理

開啟 **模型管理 → 模型來源**，按 **模型分類** 找到要用的模型。

## 模型簡稱

| 型別 | 簡稱 | 示例 |
| --- | --- | --- |
| 語音識別 | ASR | SenseVoiceSmall、Qwen3-ASR |
| 文字翻譯 | MT | HY-MT3、Index-Translate |
| 語音合成 | TTS | Piper、Kokoro |
| 語音同傳 | S2S | 阿里雲 LiveTranslate |
| 影象文字識別 | OCR | PP-OCRv5 Mobile、Manga OCR |
| 對話 | LLM | Qwen3.5；支援翻譯的 LLM 也可用作 MT |
| 漫畫檢測 | — | RT-DETR v2 |
| 畫面修復 | — | LaMa Manga |

## 功能對照 {#by-feature}

### 實時語音

| 功能 | 分步識別 | 直接識別 |
| --- | --- | --- |
| 即時翻譯 | ASR + MT + TTS（可選） | S2S |
| 浮動字幕 | ASR + MT + TTS（可選） | S2S |
| 會議口譯 | ASR + MT + TTS | S2S |
| 瀏覽器實時字幕（桌面端） | ASR + MT | S2S |

### 影象與網頁

| 功能 | 所用模型 |
| --- | --- |
| 螢幕翻譯 | OCR + MT |
| 遊戲翻譯 | OCR 模式：OCR + MT；HOOK、Unity 模式：MT |
| 漫畫翻譯 | 漫畫檢測 + OCR + MT；按修復方式選畫面修復模型 |
| 網頁、已有字幕 | 在瀏覽器擴充功能裡選翻譯服務 |

### 工具

| 功能 | 用途 | 所用模型 |
| --- | --- | --- |
| 工作臺 | 轉寫錄音 | ASR |
| 工作臺 | 翻譯文字 | MT，支援翻譯的 LLM 也可用作 MT |
| 工作臺 | 朗讀文字 | TTS |
| 工作臺 | 對話問答 | LLM |
| 音色庫 | 試聽音色 | TTS |
| 模型閘道器 | 啟動模型 | 按使用的能力選擇 |

## 本機模型 {#local}

本機模型下載到電腦上，由 Nola 在本機執行。比如想生成雙語字幕，可以下載一個 ASR 模型和一個 MT 模型。

<div class="doc-steps">

1. **選分類**

   在 **模型來源** 選擇模型分類，點 **新增**，再從 **本機模型** 選一個系列。比如要識別日語音訊，可以在 **語音識別** 裡選 SenseVoiceSmall。

2. **選版本**

   在彈窗裡先選 **執行引擎**，再選模型版本。同一個系列可能有多個引擎可選。比如選 SenseVoiceSmall 的 CrispASR 版，就用 CrispASR 來執行。安裝和選擇引擎版本見[推論引擎](./environment)。

3. **下載**

   選一個可用的下載來源，點 **安裝**，在 **下載中心** 檢視進度。

4. **啟動**

   下載完成後，在 **模型閘道器** [啟動模型](#start-models)，再到要使用的功能裡選擇它。

</div>

![本機模型的執行引擎、引數規模、模型和下載來源](/docs-image/zh-TW/getting-started/model-management/local-model-download.jpg)

## 雲端模型 {#cloud}

雲端模型透過線上服務執行。在 **模型來源** 先選用途，再選供應商。同一家供應商的識別、翻譯或合成服務可能分別列在不同分類裡。

| 模型分類 | 服務舉例 |
| --- | --- |
| 對話（LLM） | OpenAI Compatible、DeepSeek、Kimi |
| 語音識別（ASR） | Whisper(API)、MiMo STT(API)、MiniMax、阿里雲 |
| 文字翻譯（MT） | Google Translate、Microsoft Translator、MyMemory、Index Translate |
| 語音合成（TTS） | Edge TTS、OpenAI TTS(API)、MiMo TTS(API)、MiniMax TTS(API) |
| 語音同傳（S2S） | 阿里雲 LiveTranslate |

<div class="doc-steps">

1. **選供應商**

   在對應的模型分類裡點 **新增**，從 **雲端供應商** 選服務。比如想翻譯字幕文字，選 **文字翻譯 → 新增 → Google Translate**。

2. **填連線**

   在 **連線設定** 填寫頁面顯示的欄位。有 **API Key** 一欄時，填供應商提供的金鑰。預填的介面地址通常可以直接用。像 Google Translate 這類頁面沒有金鑰欄的服務，可以直接配置模型。

3. **選模型**

   在 **已新增的模型** 檢視預設型號。有 **新增模型** 按鈕時，可以用它選擇或填寫型號。對話服務也可以點 **獲取模型列表**，從供應商返回的列表裡挑選。

4. **儲存**

   點 **新增模型來源**，再開啟要使用的功能，選擇剛配置的模型。

</div>

![雲端模型的連線設定和已新增的模型](/docs-image/zh-TW/getting-started/model-management/cloud-source-settings.jpg)

## 自定義介面 {#custom}

<div class="doc-steps">

1. **新增來源**

   進入 **模型來源 → 對話 → 新增**，選 **自定義介面**。

2. **填連線**

   在 **連線設定** 填介面地址和 API Key，按供應商給出的協議選 **API 格式**。例如，服務商提供 Chat Completions 介面，就選 **OpenAI Chat Completions**。

3. **新增模型**

   在 **已新增的模型** 點 **新增模型**，填寫服務商提供的模型 ID。到 **工作臺** 切換到對話，選剛新增的模型。

</div>

![自定義介面的連線設定與 API 格式](/docs-image/zh-TW/getting-started/model-management/custom-api-settings.jpg)

![新增模型視窗中的模型 ID](/docs-image/zh-TW/getting-started/model-management/custom-model-id.jpg)

## 啟動模型 {#start-models}

<div class="doc-steps">

1. **選模型**

   開啟 **模型閘道器**，選擇這次需要的模型。例如本地雙語字幕選 ASR 和 MT。

2. **啟動**

   點 **啟動**，回到翻譯功能裡選用剛啟動的模型。

</div>

## 漫畫修復 {#repair}

在漫畫編輯器開啟 **修復方式**。選 **LaMa Manga**，就在 **模型管理 → 畫面修復** 下載 LaMa Manga。選 **Telea**，就安裝 OpenCV。對白框是純色時，可以選 **純色填充**。

畫面截圖使用簡體中文介面。
