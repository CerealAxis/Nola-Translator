<div align="center">
  <img src="assets/readme-demos/nola-readme-zh-CN.png" alt="Nola Translator：听懂外语对话，看懂屏幕上的文字" width="1000">
  <p><a href="README.md">English</a> · 简体中文 · <a href="README.zh-TW.md">繁體中文（台灣）</a> · <a href="README.zh-HK.md">繁體中文（香港）</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a></p>
</div>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-GPL%20v3-blue.svg?style=flat-square" alt="GPL v3 许可证"></a>
  <a href="https://github.com/CerealAxis/Nola-Translator/releases"><img src="https://img.shields.io/github/v/release/CerealAxis/Nola-Translator?style=flat-square&label=Release" alt="最新 GitHub 版本"></a>
  <a href="https://github.com/CerealAxis/Nola-Translator/releases/latest"><img src="https://img.shields.io/badge/Releases-Download%20Latest-2DA44E?style=flat-square&logo=github&logoColor=white" alt="下载最新版本"></a>
  <a href="https://www.nolax.org/download/"><img src="https://img.shields.io/github/downloads/CerealAxis/Nola-Translator/total?style=flat-square&amp;logo=github" alt="GitHub 下载次数"></a>
</p>

Nola Translator 是一款跨平台实时翻译应用，支持 Windows 桌面端和浏览器端；支持本地推理,也可以接入多种云端服务商。提供实时字幕、会议口译、漫画翻译等功能。

## 下载

| 平台 | 下载 |
| :--- | :--- |
| Windows x64 | [官网](https://www.nolax.org/download/) · [Releases](https://github.com/CerealAxis/Nola-Translator/releases/latest) |
| Chrome | [官网](https://nolax.org/zh-CN/download/#addon) |
| Edge | [Edge 加载项](https://microsoftedge.microsoft.com/addons/detail/lacemoffnafcfdjgjgphilmpfdljldgb) · [官网](https://nolax.org/zh-CN/download/#addon) |
| Firefox | [官网](https://nolax.org/zh-CN/download/#addon) |

**网盘**：[百度网盘](https://pan.baidu.com/s/1vq6wMwdJo_0FGo_lu6FfuA?pwd=kna2) · [夸克网盘](https://pan.quark.cn/s/ef1e11262087)

**测试版**：[GitHub Actions](https://github.com/CerealAxis/Nola-Translator/actions)

<details>
<summary>在开发者模式下安装扩展</summary>

1. 从 Nola 的浏览器设置或项目发布页下载扩展。
2. 解压扩展文件。
3. 在浏览器中打开扩展管理页面，并启用开发者模式。
4. 选择“加载已解压的扩展程序”，选择解压后的文件夹。

</details>


## 社区

<table width="100%">
  <tr>
    <td width="190"><a href="https://discord.gg/6eqXHVMmXD"><img src="https://img.shields.io/badge/CHAT-DISCORD-5865F2?style=for-the-badge&amp;logo=discord&amp;logoColor=white&amp;labelColor=000000" alt="Discord"></a></td>
    <td>在 Discord 提问，和开发者及其他用户交流。</td>
  </tr>
  <tr>
    <td width="190"><a href="https://qm.qq.com/q/XfZ71UEhsk"><img src="https://img.shields.io/badge/CHAT-QQ-0099FF?style=for-the-badge&amp;logo=tencentqq&amp;logoColor=white&amp;labelColor=000000" alt="QQ"></a></td>
    <td>中国大陆专属。</td>
  </tr>
  <tr>
    <td width="190"><a href="https://community.nolax.org"><img src="https://img.shields.io/badge/NOLA-COMMUNITY-1D72E4?style=for-the-badge&amp;labelColor=000000" alt="Nola 官方社区"></a></td>
    <td>到官方社区提交功能建议、反馈问题，或为你想要的功能投票。</td>
  </tr>
  <tr>
    <td width="190"><a href="https://nolax.org/zh-CN/docs"><img src="https://img.shields.io/badge/NOLA-DOCS-1D72E4?style=for-the-badge&amp;labelColor=000000" alt="Nola 文档站"></a></td>
    <td>查看安装指南、功能教程和常见问题。</td>
  </tr>
</table>

> [!IMPORTANT]
> ⭐️ 给我们点个 Star，您将及时收到 GitHub 上的更新通知！

<p align="center">
  <a href="https://github.com/CerealAxis/Nola-Translator">
    <img src="assets/readme-demos/nola-github-star-zh-CN.png" alt="前往 GitHub 给 Nola Translator 点 Star" width="1000">
  </a>
</p>

## 工作方式

```mermaid
graph LR
    A["声音<br/>麦克风 · 系统音频"] --> B["Nola Translator"]
    H["文字与图像<br/>网页 · 屏幕 · 游戏 · 漫画"] --> B
    B --> C{"选择处理方式"}
    C -->|"云端"| D["云端识别与翻译服务"]
    C -->|"本地"| E["本地模型<br/>识别 · 翻译 · 语音合成"]
    D --> F["字幕 · 译文 · 译音"]
    E --> F
    F --> G["浮窗 · 浏览器<br/>会议 · 游戏 · 漫画"]
```

| **服务商** | 阿里云、MiniMax、OpenAI、Gemini、Anthropic、DeepSeek、Google 翻译、Microsoft Translator、OpenAI 兼容接口、Anthropic、Ollama 等|
|---|---|
| **本地模型** | 26 个 ASR 模型、17 个翻译模型、16 个 TTS 模型、3 个 LLM 模型、17 个 OCR 模型、5 个漫画检测与分类模型、3 个图像修复模型 |
| **语言** | 60+（语音识别）· 150+（翻译）· 29+（语音合成） |
| **平台** | Windows x64 · Chrome · Edge · Firefox |
| **隐私** | 本地推理 = 100% 设备端运行，使用云端服务时，相关内容会发送给所选服务商 |

> [!TIP]
> 软件支持的语言由所选择的模型决定，不同模型支持的语言能力可能不同，清单仅供参考

## 功能

### 本地推理

- **语音识别**：使用本地 ASR 模型，将音频转换为文字。
- **文本翻译**：使用本地翻译模型处理识别结果和其他文本。
- **语音合成**：使用已配置的语音合成模型生成译音。
- **模型管理**：按需安装模型，选择计算设备，并在模型网关中管理模型能力和运行状态。

### 云端服务

| 服务或接口 | 主要用途 |
|---|---|
| **阿里云 LiveTranslate** | 端到端语音翻译 |
| **阿里云、MiniMax** | 云端语音识别 |
| **OpenAI 兼容接口** | 接入兼容的云端语言模型，用于翻译和文本处理 |
| **Anthropic** | 接入使用 Anthropic Messages 协议的模型 |
| **Ollama** | 接入 Ollama 模型 |
| **免费翻译服务** | 使用应用提供的免费翻译接口，如微软翻译、谷歌翻译、Index Translate等 |

### 音频

- **快速同传**：采集麦克风、系统音频或指定应用的声音，生成实时字幕和译文。
- **会议口译**：翻译会议双方发言，通过配置的音频设备播放或发送译音。
- **浏览器字幕**：使用标签页音频或系统音频，为网页视频显示字幕。
- **悬浮字幕**：在独立窗口中显示字幕，调整原文、译文和外观。
- **记录与导出**：保存同传记录，导出字幕，并按需保存录音。

### 界面

- **多语言界面**：支持简体中文、繁体中文、英语、日语和韩语，也可跟随系统语言。
- **工作台**：使用已配置的模型进行对话、文本处理和其他模型能力调用。
- **屏幕翻译**：选择屏幕或窗口中的文字区域，在原位置显示译文。
- **游戏翻译**：从 OCR、Hook 或剪贴板获取游戏文本，通过浮窗显示译文。
- **漫画翻译**：导入漫画，在工程中进行识别、翻译、修复、排版和编辑。
- **术语库**：管理术语，并在支持的翻译场景中选择使用。

### 功能对比

| | 桌面应用 | 浏览器扩展 |
|---|---|---|
| **功能** | 模型网关、实时字幕、会议口译、屏幕翻译、游戏翻译、漫画翻译、工作台、术语库 | 网页翻译、视频字幕、文档翻译、服务配置、术语库 |
| **使用场景** | 电脑音频、会议软件、屏幕内容、游戏和漫画 | 网页及视频 |

## 演示

### 桌面端

<table width="100%">
  <tr>
    <td width="50%" align="center" valign="top"><strong>实时字幕</strong><br><img src="assets/readme-demos/desktop-realtime.gif" alt="实时字幕演示"></td>
    <td width="50%" align="center" valign="top"><strong>双向口译</strong><br><img src="assets/readme-demos/desktop-meeting.gif" alt="双向口译演示"></td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top"><strong>游戏翻译</strong><br><img src="assets/readme-demos/desktop-game.gif" alt="游戏翻译演示"></td>
    <td width="50%" align="center" valign="top"><strong>漫画翻译</strong><br><img src="assets/readme-demos/desktop-comic.gif" alt="漫画翻译演示"></td>
  </tr>
</table>

### 浏览器扩展

<table width="100%">
  <tr>
    <td colspan="2" align="center" valign="top"><strong>网页翻译</strong><br><img src="assets/readme-demos/browser-webpage.gif" alt="网页翻译演示" width="680"></td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top"><strong>视频字幕</strong><br><img src="assets/readme-demos/browser-video.gif" alt="视频字幕演示"></td>
    <td width="50%" align="center" valign="top"><strong>文档翻译</strong><br><img src="assets/readme-demos/browser-document.gif" alt="文档翻译演示"></td>
  </tr>
</table>

### 手动构建

开发环境使用 Node.js 24、npm 11 和 Python 3.12。

```powershell
git clone https://github.com/CerealAxis/Nola-Translator.git
cd Nola-Translator
npm ci
npm run dev       # 开发
npm run build     # 构建桌面应用
```

## 参与贡献

欢迎提交 Issue 和 Pull Request。开始之前，请参考[项目工程规范](AGENTS.md)与[设计规范](docs/design-system/DESIGN.md)。

## 参考项目

| 项目 | 许可证 |
| --- | --- |
| [X-Translator](https://github.com/zhaoyx239/X-Translator) | [MIT](https://github.com/zhaoyx239/X-Translator#acknowledgements) |
| [流畅阅读（FluentRead）](https://github.com/FluentRead/FluentRead) | [GPL-3.0](https://github.com/FluentRead/FluentRead/blob/main/LICENSE) |
| [Sokuji](https://github.com/kizuna-ai-lab/sokuji) | [AGPL-3.0](https://github.com/kizuna-ai-lab/sokuji/blob/main/LICENSE) |
| [Lumina](https://github.com/lumina-tl/lumina) | [MIT](https://github.com/lumina-tl/lumina/blob/main/LICENSE) |
| [PhotoCraft](https://github.com/storytold/photocraft) | [MIT](https://github.com/storytold/photocraft/blob/main/LICENSE-MIT) 或 [Apache-2.0](https://github.com/storytold/photocraft/blob/main/LICENSE-APACHE) |
| [LunaTranslator](https://github.com/HIllya51/LunaTranslator) | [GPL-3.0](https://github.com/HIllya51/LunaTranslator/blob/main/LICENSE) |
| [Saber-Translator](https://github.com/MashiroSaber03/Saber-Translator) | [GPL-3.0](https://github.com/MashiroSaber03/Saber-Translator/blob/main/LICENSE) |
| [SayIt](https://github.com/henjicc/say-it) | [GPL-3.0](https://github.com/henjicc/say-it/blob/main/LICENSE) |

## 许可证

Nola Translator 的原创软件代码采用 [GPL-3.0](LICENSE)，文档中的原创内容采用 [CC BY-SA 4.0](LICENSE-DOCUMENTATION)。

项目使用的第三方组件、模型、字体、图标及其他资源遵循各自的许可协议。相关版权和许可信息见[第三方组件声明](THIRD_PARTY_NOTICES.md)及对应文件中的说明。

Nola Translator 的名称、文字标识及品牌标志不在上述开源许可证的品牌授权范围内。品牌标识的使用条件见[品牌使用声明](LICENSE-BRAND)。
