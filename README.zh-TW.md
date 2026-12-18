<div align="center">
  <img src="assets/readme-demos/nola-readme-zh-TW.png" alt="Nola Translator: 聽懂外語對話，看懂螢幕上的文字" width="1000">
  <p><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · 繁體中文（台灣） · <a href="README.zh-HK.md">繁體中文（香港）</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a></p>
</div>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-GPL%20v3-blue.svg?style=flat-square" alt="GPL v3 授權條款"></a>
  <a href="https://github.com/CerealAxis/Nola-Translator/releases"><img src="https://img.shields.io/github/v/release/CerealAxis/Nola-Translator?style=flat-square&label=Release" alt="最新 GitHub 版本"></a>
  <a href="https://github.com/CerealAxis/Nola-Translator/releases/latest"><img src="https://img.shields.io/badge/Releases-Download%20Latest-2DA44E?style=flat-square&logo=github&logoColor=white" alt="下載最新版本"></a>
  <a href="https://nolax.org/zh-TW/download/"><img src="https://img.shields.io/github/downloads/CerealAxis/Nola-Translator/total?style=flat-square&amp;logo=github" alt="GitHub 下載次數"></a>
</p>

Nola Translator 是一款支援 Windows 桌面與瀏覽器的跨平台即時翻譯應用程式。它支援本機推理，也能連接多種雲端服務，提供即時字幕、會議口譯、漫畫翻譯等功能。

## 下載

| 平台 | 下載 |
| :--- | :--- |
| Windows x64 | [官方網站](https://nolax.org/zh-TW/download/) · [Releases](https://github.com/CerealAxis/Nola-Translator/releases/latest) |
| Chrome | [官方網站](https://nolax.org/zh-TW/download/#addon) |
| Edge | [Edge 附加元件](https://microsoftedge.microsoft.com/addons/detail/lacemoffnafcfdjgjgphilmpfdljldgb) · [官方網站](https://nolax.org/zh-TW/download/#addon) |
| Firefox | [官方網站](https://nolax.org/zh-TW/download/#addon) |

**雲端硬碟**: [百度網盤](https://pan.baidu.com/s/1vq6wMwdJo_0FGo_lu6FfuA?pwd=kna2) · [夸克網盤](https://pan.quark.cn/s/ef1e11262087)

**測試版**: [GitHub Actions](https://github.com/CerealAxis/Nola-Translator/actions)

<details>
<summary>在開發者模式下安裝擴充功能</summary>

1. 從 Nola 的瀏覽器設定或專案發布頁下載擴充功能。
2. 解壓縮擴充檔。
3. 在瀏覽器中開啟擴充管理頁面，並啟用開發者模式。
4. 選擇“載入已解壓縮的擴充功能”，選擇解壓縮後的資料夾。

</details>

## 社群

<table width="100%">
  <tr>
    <td width="190"><a href="https://discord.gg/6eqXHVMmXD"><img src="https://img.shields.io/badge/CHAT-DISCORD-5865F2?style=for-the-badge&amp;logo=discord&amp;logoColor=white&amp;labelColor=000000" alt="Discord"></a></td>
    <td>在 Discord 提問，與開發者及其他使用者交流。</td>
  </tr>
  <tr>
    <td width="190"><a href="https://qm.qq.com/q/XfZ71UEhsk"><img src="https://img.shields.io/badge/CHAT-QQ-0099FF?style=for-the-badge&amp;logo=tencentqq&amp;logoColor=white&amp;labelColor=000000" alt="QQ"></a></td>
    <td>僅供中國大陸使用者加入。</td>
  </tr>
  <tr>
    <td width="190"><a href="https://community.nolax.org"><img src="https://img.shields.io/badge/NOLA-COMMUNITY-1D72E4?style=for-the-badge&amp;labelColor=000000" alt="Nola 官方社群"></a></td>
    <td>在官方社群提出功能建議、回報問題，或為想要的功能投票。</td>
  </tr>
  <tr>
    <td width="190"><a href="https://nolax.org/zh-TW/docs"><img src="https://img.shields.io/badge/NOLA-DOCS-1D72E4?style=for-the-badge&amp;labelColor=000000" alt="Nola 文件網站"></a></td>
    <td>查看安裝指南、功能教學與常見問題。</td>
  </tr>
</table>

> [!IMPORTANT]
> ⭐️ 歡迎在 GitHub 點個 Star，關注專案的最新動態！

<p align="center">
  <a href="https://github.com/CerealAxis/Nola-Translator">
    <img src="assets/readme-demos/nola-github-star-zh-CN.png" alt="前往 GitHub 為 Nola Translator 加上 Star" width="1000">
  </a>
</p>

## 運作方式

```mermaid
graph LR
    A["聲音<br/>麥克風 · 系統音訊"] --> B["Nola Translator"]
    H["文字與圖片<br/>網頁 · 螢幕 · 遊戲 · 漫畫"] --> B
    B --> C{"選擇處理方式"}
    C -->|"雲端"| D["雲端辨識與翻譯服務"]
    C -->|"本機"| E["本機模型<br/>辨識 · 翻譯 · 語音合成"]
    D --> F["字幕 · 譯文 · 翻譯語音"]
    E --> F
    F --> G["浮動視窗 · 瀏覽器<br/>會議 · 遊戲 · 漫畫"]
```

| **服務商** | 阿里雲、MiniMax、OpenAI、Gemini、Anthropic、DeepSeek、Google 翻譯、Microsoft Translator、OpenAI 相容介面、Ollama 等 |
|---|---|
| **本機模型** | 26 個 ASR 模型、17 個翻譯模型、16 個 TTS 模型、3 個 LLM 模型、17 個 OCR 模型、5 個漫畫偵測與分類模型、3 個影像修復模型 |
| **語言** | 60+（語音辨識）· 150+（翻譯）· 29+（語音合成） |
| **平台** | Windows x64 · Chrome · Edge · Firefox |
| **隱私** | 本機推理 = 100% 裝置端運行，使用雲端服務時，相關內容會傳送給所選服務商 |

> [!TIP]
> 不同模型支援的語言可能不同，上方清單僅供參考。

## 功能

### 本機推理

- **語音辨識**：使用本機 ASR 模型，將音訊轉換為文字。
- **文字翻譯**：使用本地翻譯模型處理辨識結果和其他文字。
- **語音合成**：使用已配置的語音合成模型產生譯音。
- **模型管理**：按需安裝模型，選擇運算設備，並在模型閘道中管理模型能力和運作狀態。

### 雲端服務

| 服務或介面 | 主要用途 |
|---|---|
| **阿里雲 LiveTranslate** | 端對端語音翻譯 |
| **阿里雲、MiniMax** | 雲端語音辨識 |
| **OpenAI 相容介面** | 存取相容的雲端語言模型，用於翻譯和文字處理 |
| **Anthropic** | 接入使用 Anthropic Messages 協定的模型 |
| **Ollama** | 接入 Ollama 模型 |
| **免費翻譯服務** | 使用應用程式提供的免費翻譯服務，如微軟翻譯、Google 翻譯、Index Translate 等 |

### 音訊

- **快速口譯**：採集麥克風、系統音訊或指定應用的聲音，產生即時字幕和譯文。
- **會議口譯**：翻譯會議雙方發言，透過配置的音訊設備播放或發送譯音。
- **瀏覽器字幕**：使用標籤頁音訊或系統音訊，為網頁影片顯示字幕。
- **懸浮字幕**：在獨立視窗中顯示字幕，調整原文、譯文和外觀。
- **記錄與匯出**：儲存口譯記錄，匯出字幕，並按需儲存錄音。

### 介面

- **多語言介面**：支援簡體中文、繁體中文、英文、日文和韓語，也可跟隨系統語言。
- **工作台**：使用已配置的模型進行對話、文字處理和其他模型能力呼叫。
- **螢幕翻譯**：選擇螢幕或視窗中的文字區域，在原始位置顯示譯文。
- **遊戲翻譯**：從 OCR、Hook 或剪貼簿取得遊戲文本，透過浮窗顯示譯文。
- **漫畫翻譯**：導入漫畫，在工程中進行辨識、翻譯、修復、排版和編輯。
- **術語庫**：管理術語，並在支援的翻譯場景中選擇使用。

### 功能比較

| | 桌面應用程式 | 瀏覽器擴充功能 |
|---|---|---|
| **功能** | 模型閘道、即時字幕、會議口譯、螢幕翻譯、遊戲翻譯、漫畫翻譯、工作台、術語庫 | 網頁翻譯、影片字幕、文件翻譯、服務設定、術語庫 |
| **使用場景** | 電腦音訊、會議軟體、螢幕內容、遊戲和漫畫 | 網頁及影片 |

## 示範

### 桌面應用程式

<table width="100%">
  <tr>
    <td width="50%" align="center" valign="top"><strong>即時字幕</strong><br><img src="assets/readme-demos/desktop-realtime.gif" alt="即時字幕示範"></td>
    <td width="50%" align="center" valign="top"><strong>雙向口譯</strong><br><img src="assets/readme-demos/desktop-meeting.gif" alt="雙向口譯示範"></td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top"><strong>遊戲翻譯</strong><br><img src="assets/readme-demos/desktop-game.gif" alt="遊戲翻譯示範"></td>
    <td width="50%" align="center" valign="top"><strong>漫畫翻譯</strong><br><img src="assets/readme-demos/desktop-comic.gif" alt="漫畫翻譯示範"></td>
  </tr>
</table>

### 瀏覽器擴充功能

<table width="100%">
  <tr>
    <td colspan="2" align="center" valign="top"><strong>網頁翻譯</strong><br><img src="assets/readme-demos/browser-webpage.gif" alt="網頁翻譯示範" width="680"></td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top"><strong>影片字幕</strong><br><img src="assets/readme-demos/browser-video.gif" alt="影片字幕示範"></td>
    <td width="50%" align="center" valign="top"><strong>文件翻譯</strong><br><img src="assets/readme-demos/browser-document.gif" alt="文件翻譯示範"></td>
  </tr>
</table>

### 手動建置

開發環境使用 Node.js 24、npm 11 和 Python 3.12。

```powershell
git clone https://github.com/CerealAxis/Nola-Translator.git
cd Nola-Translator
npm ci
npm run dev       # 開發
npm run build     # 建置桌面應用程式
```

## 參與貢獻

歡迎提交 Issue 和 Pull Request。開始之前，請參閱[專案工程規範](AGENTS.md)與[設計規範](docs/design-system/DESIGN.md)。

## 參考專案

| 專案 | 許可證 |
| --- | --- |
| [X-Translator](https://github.com/zhaoyx239/X-Translator) | [MIT](https://github.com/zhaoyx239/X-Translator#acknowledgements) |
| [流暢閱讀（FluentRead）](https://github.com/FluentRead/FluentRead) | [GPL-3.0](https://github.com/FluentRead/FluentRead/blob/main/LICENSE) |
| [Sokuji](https://github.com/kizuna-ai-lab/sokuji) | [AGPL-3.0](https://github.com/kizuna-ai-lab/sokuji/blob/main/LICENSE) |
| [Lumina](https://github.com/lumina-tl/lumina) | [MIT](https://github.com/lumina-tl/lumina/blob/main/LICENSE) |
| [PhotoCraft](https://github.com/storytold/photocraft) | [MIT](https://github.com/storytold/photocraft/blob/main/LICENSE-MIT) 或 [Apache-2.0](https://github.com/storytold/photocraft/blob/main/LICENSE-APACHE) |
| [LunaTranslator](https://github.com/HIllya51/LunaTranslator) | [GPL-3.0](https://github.com/HIllya51/LunaTranslator/blob/main/LICENSE) |
| [Saber-Translator](https://github.com/MashiroSaber03/Saber-Translator) | [GPL-3.0](https://github.com/MashiroSaber03/Saber-Translator/blob/main/LICENSE) |
| [SayIt](https://github.com/henjicc/say-it) | [GPL-3.0](https://github.com/henjicc/say-it/blob/main/LICENSE) |

## 授權條款

Nola Translator 的原創軟體程式碼採用 [GPL-3.0-only](LICENSE)，文件中的原創內容採用 [CC BY-SA 4.0](LICENSE-DOCUMENTATION)。

專案使用的第三方元件、模型、字型、圖示及其他資源遵循各自的授權條款。相關版權和授權資訊請參閱[第三方元件聲明](THIRD_PARTY_NOTICES.md)及對應檔案中的說明。

Nola Translator 的名稱、文字標誌及品牌標誌不在上述開源授權的品牌使用許可範圍內。使用條件請參閱[品牌使用聲明](LICENSE-BRAND)。
