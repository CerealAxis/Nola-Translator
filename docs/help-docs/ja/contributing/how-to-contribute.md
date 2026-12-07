---
description: "課題の選択、フォーク、ローカルプレビュー、変更の確認から Pull Request まで。"
---

# コントリビュート

ドキュメントは[執筆ガイド](./writing-guidelines)に沿って書きます。コードを変更する場合はリポジトリの AGENTS.md と設計ガイドに従います。

## 課題選び

| 変更 | 用意する情報 |
| --- | --- |
| ドキュメントの修正 | 該当箇所、実際の動作、出典 |
| チュートリアルや画像 | 読者の目的、操作手順、画像の出典 |
| 不具合の修正 | 最小の再現手順、エラー、期待する動作 |
| モデルの追加 | 公式モデルカード、ライセンス、形式、機能、エンジンの対応状況 |
| 機能や構成の変更 | 使用場面、動作の変更点、検証方法 |

既存の Issue と Pull Request を検索します。誤字やリンク切れは直接直せます。入口や構成、プロトコル、記録の動作を変える場合は [Issues](https://github.com/CerealAxis/Nola-Translator/issues) で変更範囲を相談します。ブランチごとに対象を絞ります。

## 環境

ドキュメントの編集には Git、Node.js 24、npm 11、Markdown エディターが必要です。PowerShell で確認します。

```powershell
git --version
node --version
npm --version
```

GitHub への SSH 接続には[公式の SSH キー設定手順](https://docs.github.com/ja/authentication/connecting-to-github-with-ssh/adding-a-new-ssh-key-to-your-github-account)を参照し、接続を確認します。

```powershell
ssh -T git@github.com
```

## フォーク

[リポジトリ](https://github.com/CerealAxis/Nola-Translator)をフォークし、自分のリポジトリをクローンします。

```powershell
git clone https://github.com/YOUR_USERNAME/Nola-Translator.git
cd Nola-Translator
git remote add upstream https://github.com/CerealAxis/Nola-Translator.git
git remote -v
```

origin がフォーク先、upstream が元のリポジトリを指すことを確認します。

## プレビュー

リポジトリのルートで実行し、ターミナルに表示された URL を開きます。編集内容は通常、プレビューに自動反映されます。Electron や Python、モデル、GPU が必要な作業は[開発環境](../developers/development-setup)を参照してください。

```powershell
npm ci
npm --prefix docs ci
npm run docs:dev
```

## 編集

ヘルプは `docs/help-docs/` の各言語フォルダーにあります。デザインシステムは `docs/design-system/` にあります。

| 内容 | フォルダー |
| --- | --- |
| 基本設定 | `getting-started/` |
| 機能の使い方 | `features/` |
| 問題解決と報告 | `troubleshooting/` |
| 貢献と執筆 | `contributing/` |
| 開発 | `developers/` |
| 利用規約とプライバシー | `legal/` |

ファイル名は小文字とハイフンで内容が分かるように付け、H1 は１つにします。手順は操作順に並べます。画像は docs/public/docs-image/{言語}/{分類}/{記事}/ に置き、/docs-image/ で参照します。追加や移動後に一覧ページ、サイドバー、アンカーを確認します。

## 差分とコミット

```powershell
git diff --check
git diff --stat
git diff
git status --porcelain -uall
```

対象ファイルだけをステージします。認証情報、ログ、モデル、キャッシュ、ビルド成果物、IDE の個人設定は含めません。コミットの説明は英語の命令形で、小文字から始め、ピリオドを付けません。種類には feat、fix、docs、style、refactor、perf、test、build、ci、chore があります。破壊的な変更は ! を付けて影響を説明します。

```text
docs(ja): document audio setup and verification
```

## Pull Request

```powershell
git push -u origin codex/docs-audio-setup
```

フォークから Pull Request を作成します。コミットには [GPG 署名](../developers/gpg-signing)が必要です。

## レビュー

指摘を反映したら、同じブランチへプッシュします。上流の取り込み前に作業ツリーを確認します。共有済みブランチの強制プッシュは関係者と調整し、競合は一つずつ確認します。範囲が変わったらタイトル、説明、画像も更新します。

## 質問

[Issues](https://github.com/CerealAxis/Nola-Translator/issues) または該当の Pull Request で質問できます。
