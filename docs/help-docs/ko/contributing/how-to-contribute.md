---
description: "작업을 고르고 저장소를 포크한 뒤, 로컬 미리 보기로 변경을 확인하고 Pull Request를 제출하는 방법입니다."
---

# 기여하기

문서는 [작성 가이드](./writing-guidelines)를 따릅니다. 코드 작업은 저장소의 AGENTS.md와 디자인 가이드를 확인합니다.

## 작업 선택

| 변경 | 준비할 정보 |
| --- | --- |
| 문서 수정 | 수정할 부분, 실제 동작, 출처 |
| 튜토리얼 또는 스크린샷 | 독자 작업, 전체 단계, 이미지 출처 |
| 오류 수정 | 최소 재현 단계, 오류, 기대 동작 |
| 모델 지원 | 공식 모델 카드, 라이선스, 형식, 기능, 엔진 호환성 |
| 기능 또는 구조 변경 | 사용 상황, 바뀌는 동작, 검증 계획 |

기존 이슈와 Pull Request를 검색합니다. 오타와 깨진 링크는 바로 고칩니다. 진입점, 구조, 프로토콜, 기록 동작이 바뀐다면 [Issues](https://github.com/CerealAxis/Nola-Translator/issues)에서 범위를 먼저 논의합니다. 브랜치 하나에 한 가지 작업만 담습니다.

## 환경 설정

문서 편집에는 Git, Node.js 24, npm 11, Markdown 편집기가 필요합니다. PowerShell에서 도구를 확인합니다.

```powershell
git --version
node --version
npm --version
```

SSH 연결은 [GitHub 공식 가이드](https://docs.github.com/ko/authentication/connecting-to-github-with-ssh/adding-a-new-ssh-key-to-your-github-account)에 따라 설정하고 확인합니다.

```powershell
ssh -T git@github.com
```

## 포크

[프로젝트](https://github.com/CerealAxis/Nola-Translator)를 포크한 뒤 내 저장소를 복제합니다.

```powershell
git clone https://github.com/YOUR_USERNAME/Nola-Translator.git
cd Nola-Translator
git remote add upstream https://github.com/CerealAxis/Nola-Translator.git
git remote -v
```

origin이 내 포크, upstream이 원본 프로젝트를 가리키는지 확인합니다.

## 미리 보기

저장소 루트에서 실행하고 터미널에 표시된 주소를 엽니다. 문서를 편집하면 보통 미리 보기가 자동 갱신됩니다. Electron 또는 Python, 모델, GPU가 필요한 작업은 [개발 환경](../developers/development-setup)을 확인합니다.

```powershell
npm ci
npm --prefix docs ci
npm run docs:dev
```

## 편집

도움말은 `docs/help-docs/`의 언어별 폴더에 있습니다. 디자인 시스템은 `docs/design-system/`에 있습니다.

| 내용 | 폴더 |
| --- | --- |
| 시작 및 설정 | `getting-started/` |
| 기능 사용법 | `features/` |
| 문제 해결과 제보 | `troubleshooting/` |
| 기여와 작성 | `contributing/` |
| 개발 | `developers/` |
| 약관과 개인정보 | `legal/` |

파일 이름은 의미가 드러나는 소문자와 하이픈으로 정하고 H1은 하나만 사용합니다. 단계는 실제 동작 순서로 씁니다. 이미지는 docs/public/docs-image/{언어}/{분류}/{문서}/에 넣고 /docs-image/로 연결합니다. 페이지를 추가하거나 옮겼다면 목록, 사이드바, 앵커를 확인합니다.

## 검증과 커밋

```powershell
git diff --check
git diff --stat
git diff
git status --porcelain -uall
```

작업에 해당하는 파일만 스테이징합니다. 비밀 키, 로그, 모델, 캐시, 빌드 결과물, 개인 IDE 설정은 제외합니다. 커밋 설명은 영어 명령형으로, 소문자로 시작하며 마침표를 붙이지 않습니다. feat, fix, docs, style, refactor, perf, test, build, ci, chore 등을 씁니다. 호환성을 깨는 변경은 !를 붙이고 영향을 설명합니다.

```text
docs(ko): document audio setup and verification
```

## Pull Request

```powershell
git push -u origin codex/docs-audio-setup
```

내 포크에서 Pull Request를 열고 커밋에 [GPG 서명](../developers/gpg-signing)을 설정합니다.

## 검토

피드백을 반영한 뒤 같은 브랜치에 푸시합니다. 업스트림을 병합하거나 리베이스하기 전에 작업 트리를 확인합니다. 공유한 브랜치에 강제 푸시하기 전에는 협의하고, 충돌은 하나씩 확인합니다. 작업 범위가 바뀌면 제목, 설명, 이미지도 갱신합니다.

## 질문

[Issues](https://github.com/CerealAxis/Nola-Translator/issues)나 해당 Pull Request에서 질문할 수 있습니다.
