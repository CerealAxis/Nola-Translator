<div align="center">
  <img src="assets/readme-demos/nola-readme-ko.png" alt="Nola Translator: 외국어 대화를 이해하고 화면 속 글을 읽으세요" width="1000">
  <p><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文（台灣）</a> · <a href="README.zh-HK.md">繁體中文（香港）</a> · <a href="README.ja.md">日本語</a> · 한국어</p>
</div>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-GPL%20v3-blue.svg?style=flat-square" alt="GPL v3 라이선스"></a>
  <a href="https://github.com/CerealAxis/Nola-Translator/releases"><img src="https://img.shields.io/github/v/release/CerealAxis/Nola-Translator?style=flat-square&label=Release" alt="최신 릴리스"></a>
  <a href="https://github.com/CerealAxis/Nola-Translator/releases/latest"><img src="https://img.shields.io/badge/Releases-Download%20Latest-2DA44E?style=flat-square&logo=github&logoColor=white" alt="최신 버전 다운로드"></a>
  <a href="https://nolax.org/ko/download/"><img src="https://img.shields.io/github/downloads/CerealAxis/Nola-Translator/total?style=flat-square&amp;logo=github" alt="GitHub 다운로드 수"></a>
</p>

Nola Translator는 Windows 데스크톱과 브라우저에서 사용할 수 있는 실시간 번역 앱입니다. 로컬 추론과 여러 클라우드 서비스를 지원하며, 실시간 자막, 회의 통역, 만화 번역 등의 기능을 제공합니다.

## 다운로드

| 플랫폼 | 다운로드 |
| :--- | :--- |
| Windows x64 | [공식 사이트](https://nolax.org/ko/download/) · [Releases](https://github.com/CerealAxis/Nola-Translator/releases/latest) |
| Chrome | [공식 사이트](https://nolax.org/ko/download/#addon) |
| Edge | [Edge 추가 기능](https://microsoftedge.microsoft.com/addons/detail/lacemoffnafcfdjgjgphilmpfdljldgb) · [공식 사이트](https://nolax.org/ko/download/#addon) |
| Firefox | [공식 사이트](https://nolax.org/ko/download/#addon) |

**클라우드 저장소**: [바이두 넷디스크](https://pan.baidu.com/s/1vq6wMwdJo_0FGo_lu6FfuA?pwd=kna2) · [Quark 넷디스크](https://pan.quark.cn/s/ef1e11262087)

**테스트 빌드**: [GitHub Actions](https://github.com/CerealAxis/Nola-Translator/actions)

<details>
<summary>개발자 모드에서 확장 프로그램 설치</summary>

1. Nola의 브라우저 설정이나 프로젝트 게시 페이지에서 확장 프로그램을 다운로드하세요.
2. 확장 파일의 압축을 풉니다.
3. 브라우저에서 확장 프로그램 관리 페이지를 열고 개발자 모드를 활성화하세요.
4. "압축 해제된 확장 프로그램 로드"를 선택하고 압축 해제된 폴더를 선택합니다.

</details>

## 커뮤니티

<table width="100%">
  <tr>
    <td width="190"><a href="https://discord.gg/6eqXHVMmXD"><img src="https://img.shields.io/badge/CHAT-DISCORD-5865F2?style=for-the-badge&amp;logo=discord&amp;logoColor=white&amp;labelColor=000000" alt="Discord"></a></td>
    <td>Discord에서 질문하고 개발자 및 다른 사용자와 소통하세요.</td>
  </tr>
  <tr>
    <td width="190"><a href="https://qm.qq.com/q/XfZ71UEhsk"><img src="https://img.shields.io/badge/CHAT-QQ-0099FF?style=for-the-badge&amp;logo=tencentqq&amp;logoColor=white&amp;labelColor=000000" alt="QQ"></a></td>
    <td>중국 본토 사용자 전용입니다.</td>
  </tr>
  <tr>
    <td width="190"><a href="https://community.nolax.org"><img src="https://img.shields.io/badge/NOLA-COMMUNITY-1D72E4?style=for-the-badge&amp;labelColor=000000" alt="Nola 공식 커뮤니티"></a></td>
    <td>공식 커뮤니티에서 기능을 제안하거나 문제를 제보하고, 원하는 기능에 투표하세요.</td>
  </tr>
  <tr>
    <td width="190"><a href="https://nolax.org/ko/docs"><img src="https://img.shields.io/badge/NOLA-DOCS-1D72E4?style=for-the-badge&amp;labelColor=000000" alt="Nola 문서"></a></td>
    <td>설치 가이드, 기능별 사용법, 자주 묻는 질문을 확인하세요.</td>
  </tr>
</table>

> [!IMPORTANT]
> ⭐️ GitHub에서 Star를 눌러 프로젝트를 응원하고 최신 소식도 확인하세요!

<p align="center">
  <a href="https://github.com/CerealAxis/Nola-Translator">
    <img src="assets/readme-demos/nola-github-star-zh-CN.png" alt="GitHub에서 Nola Translator에 Star 누르기" width="1000">
  </a>
</p>

## 작동 방식

```mermaid
graph LR
    A["음성<br/>마이크 · 시스템 오디오"] --> B["Nola Translator"]
    H["텍스트와 이미지<br/>웹 · 화면 · 게임 · 만화"] --> B
    B --> C{"처리 방식 선택"}
    C -->|"클라우드"| D["클라우드 인식 및 번역 서비스"]
    C -->|"로컬"| E["로컬 모델<br/>인식 · 번역 · 음성 합성"]
    D --> F["자막 · 번역문 · 번역 음성"]
    E --> F
    F --> G["플로팅 창 · 브라우저<br/>회의 · 게임 · 만화"]
```

| **서비스 제공업체** | Alibaba Cloud, MiniMax, OpenAI, Gemini, Anthropic, DeepSeek, Google Translate, Microsoft Translator, OpenAI 호환 인터페이스, Ollama 등 |
|---|---|
| **로컬 모델** | ASR 모델 26개, 번역 모델 17개, TTS 모델 16개, LLM 모델 3개, OCR 모델 17개, 만화 탐지 및 분류 모델 5개, 이미지 복원 모델 3개 |
| **언어** | 60+ (음성 인식) · 150+ (번역) · 29+ (음성 합성) |
| **플랫폼** | Windows x64 · Chrome · Edge · Firefox |
| **개인정보 보호** | 로컬 추론 = 기기에서 100% 실행, 클라우드 서비스 사용 시 관련 콘텐츠가 선택한 서비스 제공자에게 전송됩니다. |

> [!TIP]
> 지원 언어는 선택한 모델에 따라 다릅니다. 위 목록은 참고용입니다.

## 기능

### 로컬 추론

- **음성 인식**: 로컬 ASR 모델로 음성을 텍스트로 변환합니다.
- **텍스트 번역**: 로컬 번역 모델로 인식 결과와 텍스트를 번역합니다.
- **음성 합성**: 설정한 음성 합성 모델로 번역된 음성을 생성합니다.
- **모델 관리**: 필요에 따라 모델을 설치하고, 컴퓨팅 장치를 선택하고, 모델 게이트웨이에서 모델 기능 및 실행 상태를 관리합니다.

### 클라우드 서비스

| 서비스 또는 인터페이스 | 주요 목적 |
|---|---|
| **Alibaba Cloud LiveTranslate** | 엔드투엔드 음성 번역 |
| **Alibaba Cloud, MiniMax** | 클라우드 음성 인식 |
| **OpenAI 호환 인터페이스** | 번역 및 텍스트 처리를 위해 호환 가능한 클라우드 언어 모델에 액세스 |
| **Anthropic** | Anthropic Messages 프로토콜을 사용하여 모델에 액세스 |
| **Ollama** | Ollama 모델에 액세스 |
| **무료 번역 서비스** | Microsoft Translator, Google Translate, Index Translate 등 무료 번역 서비스를 사용합니다. |

### 오디오

- **실시간 통역**: 마이크, 시스템 오디오 또는 지정된 애플리케이션에서 소리를 수집하고 실시간 자막 및 번역을 생성합니다.
- **회의 통역**: 회의에서 양측의 연설을 번역하고, 설정한 오디오 장치를 통해 번역 음성을 재생하거나 전송합니다.
- **브라우저 자막**: 탭 오디오 또는 시스템 오디오를 사용하여 웹 동영상의 자막을 표시합니다.
- **플로팅 자막**: 자막을 별도의 창에 표시하고 원문, 번역, 모양을 조정합니다.
- **기록 및 내보내기**: 실시간 통역 기록 저장, 자막 내보내기, 요청 시 녹음 저장이 가능합니다.

### 인터페이스

- **다국어 인터페이스**: 중국어 간체, 중국어 번체, 영어, 일본어, 한국어를 지원하며, 시스템 언어도 따를 수 있습니다.
- **워크벤치**: 대화, 텍스트 처리 및 기타 모델 기능 호출을 위해 구성된 모델을 사용합니다.
- **화면 번역**: 화면이나 창의 텍스트 영역을 선택하면 번역된 내용이 원래 위치에 표시됩니다.
- **게임 번역**: OCR, Hook 또는 클립보드에서 게임 텍스트를 가져와서 플로팅 창을 통해 번역을 표시합니다.
- **만화 번역**: 만화를 가져와서 프로젝트에서 인식, 번역, 복원, 조판, 편집을 수행합니다.
- **용어집**: 용어를 관리하고 지원되는 번역 시나리오에 사용할 용어를 선택합니다.

### 기능 비교

| | 데스크톱 앱 | 브라우저 확장 프로그램 |
|---|---|---|
| **기능** | 모델 게이트웨이, 실시간 자막, 회의 통역, 화면 번역, 게임 번역, 만화 번역, 워크벤치, 용어집 | 웹페이지 번역, 동영상 자막, 문서 번역, 서비스 구성, 용어집 |
| **사용 환경** | 컴퓨터 오디오, 회의 소프트웨어, 화면 콘텐츠, 게임 및 만화 | 웹페이지 및 동영상 |

## 데모

### 데스크톱 앱

<table width="100%">
  <tr>
    <td width="50%" align="center" valign="top"><strong>실시간 자막</strong><br><img src="assets/readme-demos/desktop-realtime.gif" alt="실시간 자막 데모"></td>
    <td width="50%" align="center" valign="top"><strong>양방향 통역</strong><br><img src="assets/readme-demos/desktop-meeting.gif" alt="양방향 통역 데모"></td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top"><strong>게임 번역</strong><br><img src="assets/readme-demos/desktop-game.gif" alt="게임 번역 데모"></td>
    <td width="50%" align="center" valign="top"><strong>만화 번역</strong><br><img src="assets/readme-demos/desktop-comic.gif" alt="만화 번역 데모"></td>
  </tr>
</table>

### 브라우저 확장 프로그램

<table width="100%">
  <tr>
    <td colspan="2" align="center" valign="top"><strong>웹페이지 번역</strong><br><img src="assets/readme-demos/browser-webpage.gif" alt="웹페이지 번역 데모" width="680"></td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top"><strong>동영상 자막</strong><br><img src="assets/readme-demos/browser-video.gif" alt="동영상 자막 데모"></td>
    <td width="50%" align="center" valign="top"><strong>문서 번역</strong><br><img src="assets/readme-demos/browser-document.gif" alt="문서 번역 데모"></td>
  </tr>
</table>

### 소스에서 빌드

개발 환경은 Node.js 24, npm 11 및 Python 3.12를 사용합니다.

```powershell
git clone https://github.com/CerealAxis/Nola-Translator.git
cd Nola-Translator
npm ci
npm run dev       # 개발
npm run build     # 데스크톱 앱 빌드
```

## 기여하기

Issue와 Pull Request를 환영합니다. 시작하기 전에 [프로젝트 개발 규약](AGENTS.md)과 [디자인 규범](docs/design-system/DESIGN.md)을 참고하세요.

## 참고 프로젝트

| 프로젝트 | 라이선스 |
| --- | --- |
| [X-Translator](https://github.com/zhaoyx239/X-Translator) | [MIT](https://github.com/zhaoyx239/X-Translator#acknowledgements) |
| [FluentRead](https://github.com/FluentRead/FluentRead) | [GPL-3.0](https://github.com/FluentRead/FluentRead/blob/main/LICENSE) |
| [Sokuji](https://github.com/kizuna-ai-lab/sokuji) | [AGPL-3.0](https://github.com/kizuna-ai-lab/sokuji/blob/main/LICENSE) |
| [Lumina](https://github.com/lumina-tl/lumina) | [MIT](https://github.com/lumina-tl/lumina/blob/main/LICENSE) |
| [PhotoCraft](https://github.com/storytold/photocraft) | [MIT](https://github.com/storytold/photocraft/blob/main/LICENSE-MIT) 또는 [Apache-2.0](https://github.com/storytold/photocraft/blob/main/LICENSE-APACHE) |
| [LunaTranslator](https://github.com/HIllya51/LunaTranslator) | [GPL-3.0](https://github.com/HIllya51/LunaTranslator/blob/main/LICENSE) |
| [Saber-Translator](https://github.com/MashiroSaber03/Saber-Translator) | [GPL-3.0](https://github.com/MashiroSaber03/Saber-Translator/blob/main/LICENSE) |
| [SayIt](https://github.com/henjicc/say-it) | [GPL-3.0](https://github.com/henjicc/say-it/blob/main/LICENSE) |

## 라이선스

Nola Translator의 독창적인 소프트웨어 코드는 [GPL-3.0-only](LICENSE), 문서의 독창적인 내용은 [CC BY-SA 4.0](LICENSE-DOCUMENTATION)에 따라 제공됩니다.

프로젝트에서 사용하는 제3자 구성 요소, 모델, 글꼴, 아이콘 및 기타 리소스에는 각각의 라이선스가 적용됩니다. 저작권 및 라이선스 정보는 [제3자 고지](THIRD_PARTY_NOTICES.md)와 각 파일의 설명을 참고하세요.

Nola Translator의 이름, 워드마크 및 로고는 위 오픈소스 라이선스의 브랜드 사용 허가에 포함되지 않습니다. 사용 조건은 [브랜드 사용 고지](LICENSE-BRAND)를 참고하세요.
