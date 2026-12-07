---
description: "기능에 맞는 모델을 고르고 로컬 모델을 시작하거나 클라우드 제공업체 및 사용자 지정 API를 설정하세요."
---

# 모델 관리

**모델 관리 → 모델 소스**에서 원하는 모델 분류를 엽니다.

## 모델 종류

| 종류 | 약어 | 예시 |
| --- | --- | --- |
| 음성 인식 | ASR | SenseVoiceSmall, Qwen3-ASR |
| 텍스트 번역 | MT | HY-MT3, Index-Translate |
| 음성 합성 | TTS | Piper, Kokoro |
| 음성 간 통역 | S2S | Alibaba Cloud LiveTranslate |
| 문자 인식 | OCR | PP-OCRv5 Mobile, Manga OCR |
| 대화 | LLM | Qwen3.5 |
| 만화 감지 | — | RT-DETR v2 |
| 이미지 복원 | — | LaMa Manga |

번역을 지원하는 LLM은 MT 모델로도 사용할 수 있습니다.

## 기능별 모델 {#by-feature}

### 실시간 음성

| 기능 | 단계별 인식 | 직접 인식 |
| --- | --- | --- |
| 실시간 번역 | ASR + MT + TTS(선택) | S2S |
| 플로팅 자막 | ASR + MT + TTS(선택) | S2S |
| 회의 통역 | ASR + MT + TTS | S2S |
| 브라우저 실시간 자막(데스크톱) | ASR + MT | S2S |

### 이미지와 웹

| 기능 | 모델 |
| --- | --- |
| 화면 번역 | OCR + MT |
| 게임 번역 | OCR 모드는 OCR + MT, HOOK과 Unity는 MT. |
| 만화 번역 | 만화 감지 + OCR + MT. 복원 방식에 맞는 모델 선택. |
| 웹 페이지 및 기존 자막 | 브라우저 확장 프로그램에서 번역 서비스 선택. |

### 도구

| 기능 | 용도 | 모델 |
| --- | --- | --- |
| 작업대 | 녹음 받아쓰기 | ASR |
| 작업대 | 텍스트 번역 | MT / LLM |
| 작업대 | 텍스트 읽어 주기 | TTS |
| 작업대 | 대화 | LLM |
| 음색 라이브러리 | 음색 미리 듣기 | TTS |
| 모델 게이트웨이 | 모델 시작 | 필요한 기능에 맞는 모델을 선택합니다. |

## 로컬 모델 {#local}

모델을 내려받아 컴퓨터에서 실행합니다. 이중 언어 자막에는 ASR과 MT를 내려받을 수 있습니다.

<div class="doc-steps">

1. **분류 선택**

   **모델 소스**에서 분류를 고르고 **추가**를 눌러 로컬 모델 계열을 선택합니다. 일본어 인식에는 SenseVoiceSmall을 사용할 수 있습니다.

2. **버전 선택**

   실행 엔진과 모델 버전을 선택합니다. 예를 들어 SenseVoiceSmall의 CrispASR 버전에는 CrispASR을 사용합니다. 엔진 설치는 [추론 엔진](./environment)을 참고하세요.

3. **다운로드**

   다운로드 위치를 고르고 **설치**를 누릅니다. 다운로드 화면에서 진행 상황을 확인합니다.

4. **시작**

   **모델 게이트웨이**에서 [모델을 시작](#start-models)한 뒤 기능 화면에서 선택합니다.

</div>

![로컬 모델 엔진, 매개변수 규모, 버전 및 다운로드 위치](/docs-image/ko/getting-started/model-management/local-model-download.jpg)

## 클라우드 모델 {#cloud}

모델 분류를 먼저 고르고 서비스 제공자를 선택합니다. 같은 제공자의 인식, 번역, 합성 서비스가 서로 다른 분류에 있을 수 있습니다.

| 종류 | 서비스 예시 |
| --- | --- |
| 대화 | OpenAI Compatible, DeepSeek, Kimi |
| 음성 인식 | Whisper (API), MiMo STT (API), MiniMax, Alibaba Cloud |
| 텍스트 번역 | Google Translate, Microsoft Translator, MyMemory, Index Translate |
| 음성 합성 | Edge TTS, OpenAI TTS (API), MiMo TTS (API), MiniMax TTS (API) |
| 음성 간 통역 | Alibaba Cloud LiveTranslate |

<div class="doc-steps">

1. **서비스 선택**

   원하는 분류에서 **추가**를 눌러 서비스를 선택합니다. 자막을 번역하려면 텍스트 번역에서 Google Translate를 선택할 수 있습니다.

2. **연결 입력**

   **연결 설정**에 표시된 항목을 입력합니다. API 키 입력란에는 서비스 제공자의 키를 넣습니다. 기본 주소는 그대로 사용해도 됩니다. 키 입력란이 없는 서비스는 모델 설정으로 바로 이동합니다.

3. **모델 선택**

   추가된 모델에서 기본 모델을 확인합니다. **모델 추가**에서 모델을 선택하거나 입력합니다. 대화 서비스는 모델 목록을 불러와 고를 수도 있습니다.

4. **저장**

   모델 소스를 추가한 뒤 사용할 기능 화면에서 모델을 선택합니다.

</div>

![클라우드 모델 연결 설정 및 모델 목록](/docs-image/ko/getting-started/model-management/cloud-source-settings.jpg)

## 사용자 지정 연결 {#custom}

<div class="doc-steps">

1. **소스 추가**

   **모델 소스 → 대화 → 추가**에서 사용자 지정 연결을 선택합니다.

2. **연결 입력**

   연결 설정에 주소와 API 키를 입력하고 서비스가 지원하는 API 형식을 고릅니다. Chat Completions 서비스는 **OpenAI Chat Completions**를 선택합니다.

3. **모델 추가**

   **모델 추가**를 누르고 제공자의 모델 ID를 입력합니다. 저장한 뒤 작업대에서 모델을 선택합니다.

</div>

![사용자 지정 연결 설정 및 API 형식](/docs-image/ko/getting-started/model-management/custom-api-settings.jpg)

![모델 추가 창의 모델 ID](/docs-image/ko/getting-started/model-management/custom-model-id.jpg)

## 모델 시작 {#start-models}

<div class="doc-steps">

1. **모델 선택**

   **모델 게이트웨이**에서 사용할 모델을 고릅니다. 로컬 이중 언어 자막에는 ASR과 MT를 선택합니다.

2. **모델 사용**

   **시작**을 누르고 기능 화면으로 돌아가 모델을 선택합니다.

</div>

## 만화 이미지 복원 {#repair}

만화 편집기에서 복원 방식을 선택합니다. **LaMa Manga**를 쓰려면 모델 관리의 이미지 복원에서 다운로드합니다. **Telea**를 쓰려면 OpenCV를 설치합니다. 말풍선 배경이 한 색이면 단색 채우기를 선택할 수 있습니다.

스크린샷에는 중국어 간체 화면이 표시됩니다.
