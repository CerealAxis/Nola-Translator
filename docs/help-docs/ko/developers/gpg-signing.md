---
description: "Windows에서 GPG 커밋 서명을 설정하고 로컬과 GitHub에서 검증하는 방법입니다."
---

# GPG 서명

GPG 서명으로 어떤 키가 커밋을 서명했는지 확인할 수 있습니다. 서명, 공개 키, 계정 정보가 일치하면 GitHub에서 **Verified**로 표시합니다.

## 키

공개 키만 공개합니다. 비밀 키, 암호, 폐기 인증서는 안전하게 보관합니다. 푸시할 때 쓰는 SSH 인증과 커밋의 GPG 서명은 별도 설정입니다.

| 항목 | 용도 | 공개 범위 |
| --- | --- | --- |
| GPG 공개 키 | 서명을 확인하고 GitHub에 등록 | 공개할 수 있습니다. 키에 들어 있는 신원 정보를 확인하세요. |
| GPG 비밀 키와 암호 | 커밋에 서명하고 키를 보호 | 비공개로 유지합니다. |
| SSH 인증 키 | GitHub에서 Git 작업을 인증 | 공개 키만 등록합니다. |

## 설치

[GnuPG 다운로드 페이지](https://gnupg.org/download/)에서 GnuPG 또는 Gpg4win을 설치합니다. PowerShell을 다시 열어 Git, GPG, 실행 파일 경로를 확인합니다. 여러 버전이 있으면 키 관리와 서명에 같은 실행 파일을 사용합니다.

```powershell
git --version
gpg --version
Get-Command gpg
```

## 키 확인

내가 관리하는 유효한 키에 서명 기능 [S]가 있는지 확인합니다. sec는 기본 키이고 ssb는 하위 키입니다. 기존 서명 키를 다시 쓸 수 있습니다.

```powershell
gpg --list-secret-keys --keyid-format=long
```

## 키 생성

GnuPG와 GitHub가 지원하는 서명용 타원 곡선 또는 RSA 알고리즘을 고릅니다. 만료일을 정하고 갱신을 계획합니다. 예를 들어 1y는 1년입니다. GitHub에서 확인된 이메일이나 GitHub noreply 주소를 사용합니다. 암호를 정하고 백업과 폐기 인증서를 안전하게 보관합니다.

```powershell
gpg --full-generate-key
git config --get user.email
```

## 공개 키 등록

YOUR_KEY_FINGERPRINT를 전체 키 지문으로 바꿉니다. 출력된 PGP PUBLIC KEY BLOCK 전체를 복사해 **GitHub → Settings → SSH and GPG keys → New GPG key**에서 등록합니다. 출력이 비어 있다면 지문과 실행 파일을 확인합니다.

```powershell
gpg --fingerprint
gpg --armor --export YOUR_KEY_FINGERPRINT
```

## Git 설정

저장소 루트에서 이메일과 지문을 바꿔 실행합니다. 현재 저장소에만 적용됩니다. GPG 실행 파일을 지정하려면 Get-Command gpg로 확인한 경로를 git config --local gpg.program에 설정합니다.

```powershell
git config --local user.email "YOUR_VERIFIED_EMAIL"
git config --local gpg.format openpgp
git config --local user.signingkey YOUR_KEY_FINGERPRINT
git config --local commit.gpgsign true

git config --show-origin --get gpg.format
git config --show-origin --get user.signingkey
git config --show-origin --get commit.gpgsign
```

## 검증

변경 사항을 확인한 후 커밋합니다. 서명을 켰다면 일반 커밋에도 서명합니다. 한 번만 서명할 때는 -S를 사용할 수 있습니다. 로컬에서 검증한 뒤 푸시하고 GitHub에서 같은 해시의 커밋을 확인합니다.

```powershell
git log -1 --show-signature
git verify-commit HEAD
```

## 문제 해결

gpg failed to sign the data 오류가 나면 비밀 키, 만료일, 지문, 실행 파일, 암호 입력 창을 확인합니다. GitHub에서 Verified가 표시되지 않으면 공개 키 등록과 이메일 연결을 확인합니다. 다른 사람의 서명을 검증하려면 신뢰할 수 있는 출처에서 공개 키를 받아 지문을 비교합니다.

## 키 관리

만료일과 백업 복원 여부를 확인합니다. 키를 잃었다면 백업을 복원하거나 새 키를 만듭니다. 유출되면 키를 폐기하고 새 공개 키를 등록한 후 사용 범위를 확인합니다. 공유한 기록을 바꾸려면 관련자와 협의합니다. SSH 서명으로 전환할 때는 서명 형식과 키를 함께 바꿉니다.
