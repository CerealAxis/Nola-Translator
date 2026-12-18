<div align="center">
  <img src="assets/readme-demos/nola-readme-ja.png" alt="Nola Translator: 外国語の会話を聞き取り、画面の文字を読む" width="1000">
  <p><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文（台灣）</a> · <a href="README.zh-HK.md">繁體中文（香港）</a> · 日本語 · <a href="README.ko.md">한국어</a></p>
</div>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-GPL%20v3-blue.svg?style=flat-square" alt="GPL v3 ライセンス"></a>
  <a href="https://github.com/CerealAxis/Nola-Translator/releases"><img src="https://img.shields.io/github/v/release/CerealAxis/Nola-Translator?style=flat-square&label=Release" alt="最新リリース"></a>
  <a href="https://github.com/CerealAxis/Nola-Translator/releases/latest"><img src="https://img.shields.io/badge/Releases-Download%20Latest-2DA44E?style=flat-square&logo=github&logoColor=white" alt="最新版をダウンロード"></a>
  <a href="https://nolax.org/ja/download/"><img src="https://img.shields.io/github/downloads/CerealAxis/Nola-Translator/total?style=flat-square&amp;logo=github" alt="GitHub のダウンロード数"></a>
</p>

Nola Translator は、Windows デスクトップとブラウザに対応したリアルタイム翻訳アプリです。ローカル推論と複数のクラウドサービスに対応し、リアルタイム字幕、会議通訳、漫画翻訳などの機能を提供します。

## ダウンロード

| 対応環境 | ダウンロード |
| :--- | :--- |
| Windows x64 | [公式サイト](https://nolax.org/ja/download/) · [Releases](https://github.com/CerealAxis/Nola-Translator/releases/latest) |
| Chrome | [公式サイト](https://nolax.org/ja/download/#addon) |
| Edge | [Edge アドオン](https://microsoftedge.microsoft.com/addons/detail/lacemoffnafcfdjgjgphilmpfdljldgb) · [公式サイト](https://nolax.org/ja/download/#addon) |
| Firefox | [公式サイト](https://nolax.org/ja/download/#addon) |

**クラウドストレージ**: [百度網盤](https://pan.baidu.com/s/1vq6wMwdJo_0FGo_lu6FfuA?pwd=kna2) · [Quark 網盤](https://pan.quark.cn/s/ef1e11262087)

**テスト版**: [GitHub Actions](https://github.com/CerealAxis/Nola-Translator/actions)

<details>
<summary>開発者モードで拡張機能をインストールする</summary>

1. Nola のブラウザ設定またはプロジェクト公開ページから拡張機能をダウンロードします。
2. 拡張ファイルを解凍します。
3. ブラウザで拡張機能管理ページを開き、開発者モードを有効にします。
4. 「解凍した拡張機能を読み込む」を選択し、解凍したフォルダーを選択します。

</details>

## コミュニティ

<table width="100%">
  <tr>
    <td width="190"><a href="https://discord.gg/6eqXHVMmXD"><img src="https://img.shields.io/badge/CHAT-DISCORD-5865F2?style=for-the-badge&amp;logo=discord&amp;logoColor=white&amp;labelColor=000000" alt="Discord"></a></td>
    <td>Discord で質問したり、開発者や他のユーザーと交流したりできます。</td>
  </tr>
  <tr>
    <td width="190"><a href="https://qm.qq.com/q/XfZ71UEhsk"><img src="https://img.shields.io/badge/CHAT-QQ-0099FF?style=for-the-badge&amp;logo=tencentqq&amp;logoColor=white&amp;labelColor=000000" alt="QQ"></a></td>
    <td>中国本土のユーザー向けです。</td>
  </tr>
  <tr>
    <td width="190"><a href="https://community.nolax.org"><img src="https://img.shields.io/badge/NOLA-COMMUNITY-1D72E4?style=for-the-badge&amp;labelColor=000000" alt="Nola 公式コミュニティ"></a></td>
    <td>公式コミュニティで機能を提案したり、不具合を報告したり、欲しい機能に投票したりできます。</td>
  </tr>
  <tr>
    <td width="190"><a href="https://nolax.org/ja/docs"><img src="https://img.shields.io/badge/NOLA-DOCS-1D72E4?style=for-the-badge&amp;labelColor=000000" alt="Nola ドキュメント"></a></td>
    <td>インストール手順、機能の使い方、よくある質問を確認できます。</td>
  </tr>
</table>

> [!IMPORTANT]
> ⭐️ GitHub で Star を付けて、プロジェクトの最新情報をチェック！

<p align="center">
  <a href="https://github.com/CerealAxis/Nola-Translator">
    <img src="assets/readme-demos/nola-github-star-zh-CN.png" alt="GitHub で Nola Translator に Star を付ける" width="1000">
  </a>
</p>

## 仕組み

```mermaid
graph LR
    A["音声<br/>マイク · システム音声"] --> B["Nola Translator"]
    H["テキストと画像<br/>ウェブ · 画面 · ゲーム · 漫画"] --> B
    B --> C{"処理方法を選択"}
    C -->|"クラウド"| D["クラウド認識・翻訳サービス"]
    C -->|"ローカル"| E["ローカルモデル<br/>認識 · 翻訳 · 音声合成"]
    D --> F["字幕 · 訳文 · 翻訳音声"]
    E --> F
    F --> G["フローティングウィンドウ · ブラウザ<br/>会議 · ゲーム · 漫画"]
```

| **サービスプロバイダー** | Alibaba Cloud、MiniMax、OpenAI、Gemini、Anthropic、DeepSeek、Google Translate、Microsoft Translator、OpenAI 互換インターフェイス、Ollama など。 |
|---|---|
| **ローカルモデル** | 26 個の ASR モデル、17 個の翻訳モデル、16 個の TTS モデル、3 個の LLM モデル、17 個の OCR モデル、5 個の漫画検出・分類モデル、3 個の画像復元モデル |
| **言語** | 60+ (音声認識) · 150+ (翻訳) · 29+ (音声合成) |
| **対応環境** | Windows x64 · Chrome · Edge · Firefox |
| **プライバシー** | ローカル推論はすべてデバイス上で実行されます。クラウドサービスの利用時は、関連する内容が選択したサービスプロバイダーに送信されます。 |

> [!TIP]
> 対応言語はモデルによって異なります。上の一覧は目安です。

## 機能

### ローカル推論

- **音声認識**：ローカルの ASR モデルで音声を文字に変換します。
- **テキスト翻訳**：ローカル翻訳モデルで認識結果やその他のテキストを翻訳します。
- **音声合成**：設定した音声合成モデルで翻訳音声を生成します。
- **モデル管理**： オンデマンドでモデルをインストールし、コンピューティング デバイスを選択し、モデル ゲートウェイでモデルの機能と実行ステータスを管理します。

### クラウドサービス

| サービスまたはインターフェース | 主な目的 |
|---|---|
| **Alibaba Cloud LiveTranslate** | エンドツーエンドの音声翻訳 |
| **Alibaba Cloud、MiniMax** | クラウド音声認識 |
| **OpenAI互換インターフェース** | 互換性のあるクラウド言語モデルにアクセスして翻訳とテキスト処理を行う |
| **Anthropic** | Anthropic Messages プロトコルを使用してモデルにアクセスする |
| **Ollama** | Ollama モデルにアクセスする |
| **無料翻訳サービス** | Microsoft Translator、Google Translate、Index Translate などの無料翻訳サービスを利用します。 |

### 音声

- **リアルタイム通訳**：マイク、システムオーディオ、または指定したアプリケーションから音声を収集し、リアルタイムの字幕と翻訳を生成します。
- **会議通訳**： 会議の双方の発言を翻訳し、設定されたオーディオ デバイスを介して翻訳音声を再生または送信します。
- **ブラウザ字幕**： タブオーディオまたはシステムオーディオを使用して、ウェブ動画の字幕を表示します。
- **フローティング字幕**： 字幕を別ウィンドウで表示し、原文、翻訳、見た目を調整します。
- **履歴とエクスポート**：リアルタイム通訳の記録の保存、字幕のエクスポート、必要に応じた音声の保存が可能です。

### インターフェース

- **多言語インターフェース**： 簡体字中国語、繁体字中国語、英語、日本語、韓国語をサポートし、システム言語に従うこともできます。
- **ワークベンチ**： 設定されたモデルを対話、テキスト処理、その他のモデル機能の呼び出しに使用します。
- **画面翻訳**：画面やウィンドウ内の文字領域を選び、元の位置に翻訳を表示します。
- **ゲーム翻訳**： OCR、フック、またはクリップボードからゲーム テキストを取得し、フローティング ウィンドウを通じて翻訳を表示します。
- **漫画翻訳**： コミックをインポートし、プロジェクト内で識別、翻訳、修復、組版、編集を実行します。
- **用語集**： 用語を管理し、サポートされている翻訳シナリオで使用する用語を選択します。

### 機能比較

| | デスクトップアプリ | ブラウザ拡張機能 |
|---|---|---|
| **機能** | モデルゲートウェイ、リアルタイム字幕、会議通訳、画面翻訳、ゲーム翻訳、漫画翻訳、ワークベンチ、用語集 | ウェブページ翻訳、動画字幕、文書翻訳、サービス構成、用語集 |
| **利用シーン** | コンピュータオーディオ、会議ソフトウェア、画面コンテンツ、ゲーム、コミック | ウェブページと動画 |

## デモ

### デスクトップアプリ

<table width="100%">
  <tr>
    <td width="50%" align="center" valign="top"><strong>リアルタイム字幕</strong><br><img src="assets/readme-demos/desktop-realtime.gif" alt="リアルタイム字幕のデモ"></td>
    <td width="50%" align="center" valign="top"><strong>双方向通訳</strong><br><img src="assets/readme-demos/desktop-meeting.gif" alt="双方向通訳のデモ"></td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top"><strong>ゲーム翻訳</strong><br><img src="assets/readme-demos/desktop-game.gif" alt="ゲーム翻訳のデモ"></td>
    <td width="50%" align="center" valign="top"><strong>漫画翻訳</strong><br><img src="assets/readme-demos/desktop-comic.gif" alt="漫画翻訳のデモ"></td>
  </tr>
</table>

### ブラウザ拡張機能

<table width="100%">
  <tr>
    <td colspan="2" align="center" valign="top"><strong>ウェブページ翻訳</strong><br><img src="assets/readme-demos/browser-webpage.gif" alt="ウェブページ翻訳のデモ" width="680"></td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top"><strong>動画字幕</strong><br><img src="assets/readme-demos/browser-video.gif" alt="動画字幕のデモ"></td>
    <td width="50%" align="center" valign="top"><strong>文書翻訳</strong><br><img src="assets/readme-demos/browser-document.gif" alt="文書翻訳のデモ"></td>
  </tr>
</table>

### ソースからビルド

開発環境は Node.js 24、npm 11、Python 3.12 を使用します。

```powershell
git clone https://github.com/CerealAxis/Nola-Translator.git
cd Nola-Translator
npm ci
npm run dev       # 開発
npm run build     # デスクトップアプリをビルド
```

## コントリビューション

Issue や Pull Request を歓迎します。始める前に、[プロジェクトの開発規約](AGENTS.md)と[デザイン規範](docs/design-system/DESIGN.md)をご確認ください。

## 参考プロジェクト

| プロジェクト | ライセンス |
| --- | --- |
| [X-Translator](https://github.com/zhaoyx239/X-Translator) | [MIT](https://github.com/zhaoyx239/X-Translator#acknowledgements) |
| [FluentRead](https://github.com/FluentRead/FluentRead) | [GPL-3.0](https://github.com/FluentRead/FluentRead/blob/main/LICENSE) |
| [Sokuji](https://github.com/kizuna-ai-lab/sokuji) | [AGPL-3.0](https://github.com/kizuna-ai-lab/sokuji/blob/main/LICENSE) |
| [Lumina](https://github.com/lumina-tl/lumina) | [MIT](https://github.com/lumina-tl/lumina/blob/main/LICENSE) |
| [PhotoCraft](https://github.com/storytold/photocraft) | [MIT](https://github.com/storytold/photocraft/blob/main/LICENSE-MIT) または [Apache-2.0](https://github.com/storytold/photocraft/blob/main/LICENSE-APACHE) |
| [LunaTranslator](https://github.com/HIllya51/LunaTranslator) | [GPL-3.0](https://github.com/HIllya51/LunaTranslator/blob/main/LICENSE) |
| [Saber-Translator](https://github.com/MashiroSaber03/Saber-Translator) | [GPL-3.0](https://github.com/MashiroSaber03/Saber-Translator/blob/main/LICENSE) |
| [SayIt](https://github.com/henjicc/say-it) | [GPL-3.0](https://github.com/henjicc/say-it/blob/main/LICENSE) |

## ライセンス

Nola Translator のオリジナルのソフトウェアコードは [GPL-3.0-only](LICENSE)、ドキュメントのオリジナル部分は [CC BY-SA 4.0](LICENSE-DOCUMENTATION) の下で提供されます。

サードパーティのコンポーネント、モデル、フォント、アイコンなどには、それぞれのライセンスが適用されます。著作権とライセンスの詳細は[サードパーティ通知](THIRD_PARTY_NOTICES.md)および各ファイルの記載をご確認ください。

Nola Translator の名称、ワードマーク、ロゴは、上記のオープンソースライセンスによるブランド使用許諾の対象外です。使用条件は[ブランド使用に関する声明](LICENSE-BRAND)をご確認ください。
