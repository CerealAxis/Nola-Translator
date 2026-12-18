<div align="center">
  <img src="assets/readme-demos/nola-readme-en.png" alt="Nola Translator: Understand spoken languages and read text on your screen" width="1000">
  <p>English · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文（台灣）</a> · <a href="README.zh-HK.md">繁體中文（香港）</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a></p>
</div>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-GPL%20v3-blue.svg?style=flat-square" alt="GPL v3 license"></a>
  <a href="https://github.com/CerealAxis/Nola-Translator/releases"><img src="https://img.shields.io/github/v/release/CerealAxis/Nola-Translator?style=flat-square&label=Release" alt="Latest GitHub release"></a>
  <a href="https://github.com/CerealAxis/Nola-Translator/releases/latest"><img src="https://img.shields.io/badge/Releases-Download%20Latest-2DA44E?style=flat-square&logo=github&logoColor=white" alt="Download latest release"></a>
  <a href="https://nolax.org/download/"><img src="https://img.shields.io/github/downloads/CerealAxis/Nola-Translator/total?style=flat-square&amp;logo=github" alt="Total GitHub downloads"></a>
</p>

Nola Translator is a real-time translation app for Windows and browsers. It supports local inference and a range of cloud providers, with features such as live captions, meeting interpretation, and comic translation.

## Download

| Platform | Download |
| :--- | :--- |
| Windows x64 | [Official site](https://nolax.org/download/) · [Releases](https://github.com/CerealAxis/Nola-Translator/releases/latest) |
| Chrome | [Official site](https://nolax.org/download/#addon) |
| Edge | [Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/lacemoffnafcfdjgjgphilmpfdljldgb) · [Official site](https://nolax.org/download/#addon) |
| Firefox | [Official site](https://nolax.org/download/#addon) |

**Cloud storage**: [Baidu Netdisk](https://pan.baidu.com/s/1vq6wMwdJo_0FGo_lu6FfuA?pwd=kna2) · [Quark Netdisk](https://pan.quark.cn/s/ef1e11262087)

**Test builds**: [GitHub Actions](https://github.com/CerealAxis/Nola-Translator/actions)

<details>
<summary>Install the extension in developer mode</summary>

1. Download the extension from Nola browser settings or the project releases page.
2. Extract the extension archive.
3. Open the extension management page in your browser and enable developer mode.
4. Select “Load unpacked” and choose the extracted folder.

</details>

## Community

<table width="100%">
  <tr>
    <td width="190"><a href="https://discord.gg/6eqXHVMmXD"><img src="https://img.shields.io/badge/CHAT-DISCORD-5865F2?style=for-the-badge&amp;logo=discord&amp;logoColor=white&amp;labelColor=000000" alt="Discord"></a></td>
    <td>Ask questions and talk with developers and other users on Discord.</td>
  </tr>
  <tr>
    <td width="190"><a href="https://qm.qq.com/q/XfZ71UEhsk"><img src="https://img.shields.io/badge/CHAT-QQ-0099FF?style=for-the-badge&amp;logo=tencentqq&amp;logoColor=white&amp;labelColor=000000" alt="QQ"></a></td>
    <td>For users in mainland China.</td>
  </tr>
  <tr>
    <td width="190"><a href="https://community.nolax.org"><img src="https://img.shields.io/badge/NOLA-COMMUNITY-1D72E4?style=for-the-badge&amp;labelColor=000000" alt="Nola Community"></a></td>
    <td>Suggest features, report issues, or vote for ideas in the official community.</td>
  </tr>
  <tr>
    <td width="190"><a href="https://nolax.org/en/docs"><img src="https://img.shields.io/badge/NOLA-DOCS-1D72E4?style=for-the-badge&amp;labelColor=000000" alt="Nola Docs"></a></td>
    <td>Find installation guides, feature tutorials, and answers to common questions.</td>
  </tr>
</table>

> [!IMPORTANT]
> ⭐️ Give us a Star on GitHub and follow project updates!

<p align="center">
  <a href="https://github.com/CerealAxis/Nola-Translator">
    <img src="assets/readme-demos/nola-github-star-zh-CN.png" alt="Star Nola Translator on GitHub" width="1000">
  </a>
</p>

## How It Works

```mermaid
graph LR
    A["Audio<br/>Microphone · System audio"] --> B["Nola Translator"]
    H["Text and images<br/>Web · Screen · Games · Comics"] --> B
    B --> C{"Choose processing"}
    C -->|"Cloud"| D["Cloud recognition and translation"]
    C -->|"Local"| E["Local models<br/>Recognition · Translation · Speech synthesis"]
    D --> F["Captions · Translation · Translated speech"]
    E --> F
    F --> G["Overlay · Browser<br/>Meetings · Games · Comics"]
```

| **Providers** | Alibaba Cloud, MiniMax, OpenAI, Gemini, Anthropic, DeepSeek, Google Translate, Microsoft Translator, OpenAI compatible interface, Ollama, etc. |
|---|---|
| **Local Models** | 26 ASR models, 17 translation models, 16 TTS models, 3 LLM models, 17 OCR models, 5 comic detection and classification models, 3 image restoration models |
| **Languages** | 60+ (speech recognition) · 150+ (translation) · 29+ (speech synthesis) |
| **Platforms** | Windows x64 · Chrome · Edge · Firefox |
| **Privacy** | Local inference runs entirely on your device; cloud services receive the relevant content when selected. |

> [!TIP]
> Supported languages vary by model. Use the list above as a reference.

## Features

### Local Inference

- **Speech Recognition**: Convert audio to text with a local ASR model.
- **Text Translation**: Translate recognition results and other text with a local model.
- **Speech Synthesis**: Generate translated speech with a configured speech synthesis model.
- **Model Management**: Install models on demand, select computing devices, and manage model capabilities and running status in the model gateway.

### Cloud Services

| Service or API | Purpose |
|---|---|
| **Alibaba Cloud LiveTranslate** | End-to-end speech translation |
| **Alibaba Cloud, MiniMax** | Cloud speech recognition |
| **OpenAI compatible interface** | Access compatible cloud language models for translation and text processing |
| **Anthropic** | Access models using the Anthropic Messages protocol |
| **Ollama** | Access the Ollama model |
| **Free translation service** | Use free translation services provided by the application, including Microsoft Translator, Google Translate and Index Translate. |

### Audio

- **Quick Interpretation**: Capture microphone, system or selected application audio to generate live captions and translations.
- **Meeting Interpretation**: Translate both sides of a meeting and play or send translated speech through configured audio devices.
- **Browser Captions**: Show captions for web videos using tab or system audio.
- **Floating Captions**: Display captions in a separate window and adjust the original text, translation and appearance.
- **History and Export**: Save interpretation history, export subtitles and optionally save audio recordings.

### Interface

- **Multilingual Interface**: Supports Simplified Chinese, Traditional Chinese, English, Japanese and Korean, and can also follow the system language.
- **Workbench**: Use configured models for conversation, text processing and other capabilities.
- **Screen Translation**: Select text on a screen or window and display the translation in place.
- **Game Translation**: Capture game text through OCR, Hook or the clipboard and display translations in a floating window.
- **Comic Translation**: Import comics and recognize, translate, inpaint, typeset and edit them in a project.
- **Glossary**: Manage terminology and select a glossary in supported translation scenarios.

### Feature comparison

| | Desktop application | Browser extension |
|---|---|---|
| **Features** | Model Gateway, Live Subtitles, Conference Interpretation, Screen Translation, Game Translation, Comic Translation, Workbench, Glossary | Web page translation, video subtitles, document translation, service configuration, glossary |
| **Use cases** | Computer audio, conferencing software, screen content, games and comics | Web pages and videos |

## Demos

### Desktop app

<table width="100%">
  <tr>
    <td width="50%" align="center" valign="top"><strong>Live captions</strong><br><img src="assets/readme-demos/desktop-realtime.gif" alt="Live captions demo"></td>
    <td width="50%" align="center" valign="top"><strong>Two-way interpretation</strong><br><img src="assets/readme-demos/desktop-meeting.gif" alt="Two-way interpretation demo"></td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top"><strong>Game translation</strong><br><img src="assets/readme-demos/desktop-game.gif" alt="Game translation demo"></td>
    <td width="50%" align="center" valign="top"><strong>Comic translation</strong><br><img src="assets/readme-demos/desktop-comic.gif" alt="Comic translation demo"></td>
  </tr>
</table>

### Browser extension

<table width="100%">
  <tr>
    <td colspan="2" align="center" valign="top"><strong>Web page translation</strong><br><img src="assets/readme-demos/browser-webpage.gif" alt="Web page translation demo" width="680"></td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top"><strong>Video captions</strong><br><img src="assets/readme-demos/browser-video.gif" alt="Video captions demo"></td>
    <td width="50%" align="center" valign="top"><strong>Document translation</strong><br><img src="assets/readme-demos/browser-document.gif" alt="Document translation demo"></td>
  </tr>
</table>

### Build from source

The development environment uses Node.js 24, npm 11 and Python 3.12.

```powershell
git clone https://github.com/CerealAxis/Nola-Translator.git
cd Nola-Translator
npm ci
npm run dev       # development
npm run build     # build desktop application
```

## Contributing

Issues and pull requests are welcome. Before getting started, see the [project engineering guidelines](AGENTS.md) and [design guidelines](docs/design-system/DESIGN.md).

## Reference Projects

| Project | License |
| --- | --- |
| [X-Translator](https://github.com/zhaoyx239/X-Translator) | [MIT](https://github.com/zhaoyx239/X-Translator#acknowledgements) |
| [FluentRead](https://github.com/FluentRead/FluentRead) | [GPL-3.0](https://github.com/FluentRead/FluentRead/blob/main/LICENSE) |
| [Sokuji](https://github.com/kizuna-ai-lab/sokuji) | [AGPL-3.0](https://github.com/kizuna-ai-lab/sokuji/blob/main/LICENSE) |
| [Lumina](https://github.com/lumina-tl/lumina) | [MIT](https://github.com/lumina-tl/lumina/blob/main/LICENSE) |
| [PhotoCraft](https://github.com/storytold/photocraft) | [MIT](https://github.com/storytold/photocraft/blob/main/LICENSE-MIT) or [Apache-2.0](https://github.com/storytold/photocraft/blob/main/LICENSE-APACHE) |
| [LunaTranslator](https://github.com/HIllya51/LunaTranslator) | [GPL-3.0](https://github.com/HIllya51/LunaTranslator/blob/main/LICENSE) |
| [Saber-Translator](https://github.com/MashiroSaber03/Saber-Translator) | [GPL-3.0](https://github.com/MashiroSaber03/Saber-Translator/blob/main/LICENSE) |
| [SayIt](https://github.com/henjicc/say-it) | [GPL-3.0](https://github.com/henjicc/say-it/blob/main/LICENSE) |

## License

Nola Translator’s original software code is licensed under [GPL-3.0-only](LICENSE); original documentation is licensed under [CC BY-SA 4.0](LICENSE-DOCUMENTATION).

Third-party components, models, fonts, icons and other assets retain their respective licenses. See [Third-Party Notices](THIRD_PARTY_NOTICES.md) and the relevant files for copyright and license information.

The Nola Translator name, wordmark and logos are not covered by the brand permissions of these open-source licenses. See the [brand usage notice](LICENSE-BRAND) for terms of use.
