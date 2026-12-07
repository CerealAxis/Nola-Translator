---
description: "Windows で Git コミットの GPG 署名を設定し、ローカルと GitHub で検証します。"
---

# GPG 署名

GPG 署名により、コミットをどの鍵で署名したか確認できます。署名、公開鍵、アカウント情報が一致すると、GitHub に **Verified** が表示されます。

## 鍵

公開できるのは公開鍵です。秘密鍵、パスフレーズ、失効証明書は安全な場所に保管します。プッシュ時の SSH 認証と GPG 署名は別の設定です。

| 項目 | 用途 | 公開範囲 |
| --- | --- | --- |
| GPG 公開鍵 | 署名を検証し、GitHub に登録する | 公開可。含まれる本人情報を確認します。 |
| GPG 秘密鍵とパスフレーズ | コミットに署名し、鍵を保護する | 非公開。 |
| SSH 認証鍵 | GitHub の Git 操作を認証する | GitHub には公開鍵のみ登録します。 |

## インストール

[GnuPG のダウンロードページ](https://gnupg.org/download/)から GnuPG または Gpg4win を入れます。PowerShell を開き直して Git、GPG、実行ファイルのパスを確認します。複数インストールされている場合は、署名時と鍵の管理時に同じものを使います。

```powershell
git --version
gpg --version
Get-Command gpg
```

## 鍵の確認

自分が管理する有効な鍵に署名機能 [S] があるか確認します。sec は主鍵、ssb は副鍵です。有効な署名鍵は再利用できます。

```powershell
gpg --list-secret-keys --keyid-format=long
```

## 鍵の作成

GnuPG と GitHub が対応する、署名可能な楕円曲線または RSA アルゴリズムを選びます。有効期限（例 1y）を決めて更新を予定します。GitHub で確認済みのメールアドレスか、GitHub の noreply アドレスを使います。パスフレーズを設定し、バックアップと失効証明書を安全な場所に保管します。

```powershell
gpg --full-generate-key
git config --get user.email
```

## 公開鍵の登録

YOUR_KEY_FINGERPRINT を完全なフィンガープリントに置き換えます。出力された PGP PUBLIC KEY BLOCK をすべてコピーして、**GitHub → Settings → SSH and GPG keys → New GPG key** で登録します。出力が空の場合はフィンガープリントと実行ファイルを確認します。

```powershell
gpg --fingerprint
gpg --armor --export YOUR_KEY_FINGERPRINT
```

## Git の設定

メールアドレスとフィンガープリントを置き換えて、リポジトリのルートで実行します。設定の対象は現在のリポジトリです。GPG を指定する場合は、Get-Command gpg で確認したパスを git config --local gpg.program に渡します。

```powershell
git config --local user.email "YOUR_VERIFIED_EMAIL"
git config --local gpg.format openpgp
git config --local user.signingkey YOUR_KEY_FINGERPRINT
git config --local commit.gpgsign true

git config --show-origin --get gpg.format
git config --show-origin --get user.signingkey
git config --show-origin --get commit.gpgsign
```

## 署名の確認

差分を確認してから実際の変更をコミットします。署名を有効にしておくと通常のコミットにも署名できます。個別には -S を使います。ローカルで検証し、プッシュ後に GitHub で同じハッシュのコミットを確認します。

```powershell
git log -1 --show-signature
git verify-commit HEAD
```

## トラブル対応

gpg failed to sign the data が出た場合は、秘密鍵、有効期限、フィンガープリント、呼び出される GPG、パスフレーズ入力を確認します。GitHub で Verified が出ない場合は公開鍵の登録状況とメールアドレスの関連付けを確認します。他の人の署名を検証するときは、信頼できる経路で公開鍵を入手し、フィンガープリントを照合します。

## 鍵の管理

鍵の期限とバックアップを確認します。紛失したらバックアップから復元するか、新しく作成します。漏えいしたら鍵を失効させ、新しい公開鍵を登録し、利用範囲を確認します。共有済みの履歴を書き換える場合は関係者と調整します。SSH 署名に移行するときは署名形式と鍵を一緒に変更します。
