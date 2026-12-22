<div align="center">
  <img src="assets/readme-demos/nola-readme-ja.png" alt="Nola Translator: 外国語の会話を聞き取り、画面の文字を読む" width="1000">
  <p><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文（台灣）</a> · <a href="README.zh-HK.md">繁體中文（香港）</a> · 日本語 · <a href="README.ko.md">한국어</a></p>
</div>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-GPL%20v3-blue.svg?style=flat-square" alt="GPL v3 ライセンス"></a>
  <a href="https://github.com/CerealAxis/Nola-Translator/releases"><img src="https://img.shields.io/github/v/release/CerealAxis/Nola-Translator?style=flat-square&label=Release" alt="最新リリース"></a>
  <a href="https://github.com/CerealAxis/Nola-Translator/releases/latest"><img src="https://img.shields.io/badge/Releases-Download%20Latest-2DA44E?style=flat-square&logo=github&logoColor=white" alt="最新版をダウンロード"></a>
  <a href="https://www.nolax.org/ja/download/"><img src="https://img.shields.io/github/downloads/CerealAxis/Nola-Translator/total?style=flat-square&amp;logo=github" alt="GitHub のダウンロード数"></a>
</p>

Nola Translator は、複数の OS で使えるオープンソースの AI 翻訳アプリです。音声入力やリアルタイム翻訳、会議通訳のほか、ゲーム、ファイル、画面上の文字、Web ページの翻訳に対応しています。端末上でモデルを実行することも、クラウドサービスや独自の API に接続することもできます。

## ダウンロード

| プラットフォーム | アーキテクチャ | ダウンロード |
| :--- | :--- | :--- |
| Windows | x64 | [公式サイト](https://www.nolax.org/ja/download/#desktop) · [Releases](https://github.com/CerealAxis/Nola-Translator/releases/latest) |
| macOS | Apple Silicon / Intel | [公式サイト](https://www.nolax.org/ja/download/#desktop) · [Releases](https://github.com/CerealAxis/Nola-Translator/releases/latest) |
| Linux | x64 | [公式サイト](https://www.nolax.org/ja/download/#desktop) · [Releases](https://github.com/CerealAxis/Nola-Translator/releases/latest) |
| Chrome | — | [公式サイト](https://www.nolax.org/ja/download/#addon) |
| Edge | — | [Edge アドオン](https://microsoftedge.microsoft.com/addons/detail/lacemoffnafcfdjgjgphilmpfdljldgb) · [公式サイト](https://www.nolax.org/ja/download/#addon) |
| Firefox | — | [公式サイト](https://www.nolax.org/ja/download/#addon) |

**クラウドストレージ**: [百度網盤](https://pan.baidu.com/s/1vq6wMwdJo_0FGo_lu6FfuA?pwd=kna2) · [Quark 網盤](https://pan.quark.cn/s/ef1e11262087)

**テスト版**: [GitHub Actions](https://github.com/CerealAxis/Nola-Translator/actions)

<details>
<summary>Chrome または Edge に拡張機能を手動でインストールする</summary>

1. [ダウンロードページ](https://www.nolax.org/ja/download/#addon)から、お使いのブラウザー用の ZIP ファイルをダウンロードします。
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
    <td width="190"><a href="https://docs.nolax.org/ja/"><img src="https://img.shields.io/badge/NOLA-DOCS-1D72E4?style=for-the-badge&amp;labelColor=000000" alt="Nola ドキュメント"></a></td>
    <td>インストール手順、機能の使い方、よくある質問を確認できます。</td>
  </tr>
</table>

> [!IMPORTANT]
> ⭐️ Nola Translator を気に入っていただけたら、GitHub でスターをお願いします。

<p align="center">
  <a href="https://github.com/CerealAxis/Nola-Translator">
    <img src="assets/readme-demos/nola-github-star-zh-CN.png" alt="GitHub で Nola Translator に Star を付ける" width="1000">
  </a>
</p>

## 機能

### 音声入力

入力欄にカーソルを置いて話すと、音声が文字に変換されます。言い間違いや重複を自動で修正し、読みやすい文章に整えることもできます。

<table width="100%">
  <tr>
    <td width="50%" align="center" valign="top"><strong>▶ 音声入力</strong><br><a href="assets/readme-demos/zh-CN/input.mp4"><img src="assets/readme-demos/zh-CN/input.png" alt="音声入力のデモ"></a></td>
    <td width="50%" align="center" valign="top"><strong>▶ 文章の自動修正</strong><br><a href="assets/readme-demos/zh-CN/polish.mp4"><img src="assets/readme-demos/zh-CN/polish.png" alt="文章の自動修正のデモ"></a></td>
  </tr>
</table>

### AI アシスタント

声で指示して、翻訳や選択した文章の書き換え、AI への質問ができます。ワークベンチでは、設定したモデルとチャットできます。

<table width="100%">
  <tr>
    <td width="50%" align="center" valign="top"><strong>▶ 音声翻訳</strong><br><a href="assets/readme-demos/zh-CN/translate.mp4"><img src="assets/readme-demos/zh-CN/translate.png" alt="音声翻訳のデモ"></a></td>
    <td width="50%" align="center" valign="top"><strong>▶ 選択した文章の書き換え</strong><br><a href="assets/readme-demos/zh-CN/edit.mp4"><img src="assets/readme-demos/zh-CN/edit.png" alt="選択した文章の書き換えのデモ"></a></td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top"><strong>▶ 音声で質問</strong><br><a href="assets/readme-demos/zh-CN/ask.mp4"><img src="assets/readme-demos/zh-CN/ask.png" alt="音声で質問のデモ"></a></td>
    <td width="50%" align="center" valign="top"><strong>▶ AI ワークベンチ</strong><br><a href="assets/readme-demos/zh-CN/workbench.mp4"><img src="assets/readme-demos/zh-CN/workbench.png" alt="AI ワークベンチのデモ"></a></td>
  </tr>
</table>

### リアルタイム翻訳

マイクやシステム全体、特定のアプリの音声をリアルタイムで翻訳します。ライブ配信や動画、オンライン講座を見ながら、フローティング字幕で原文と訳文を確認できます。

<table width="100%">
  <tr>
    <td width="50%" align="center" valign="top"><strong>▶ リアルタイムの二言語字幕</strong><br><a href="assets/readme-demos/zh-CN/realtime.mp4"><img src="assets/readme-demos/zh-CN/realtime.png" alt="リアルタイムの二言語字幕のデモ"></a></td>
    <td width="50%" align="center" valign="top"><strong>▶ 字幕の表示とレイアウト</strong><br><a href="assets/readme-demos/zh-CN/style.mp4"><img src="assets/readme-demos/zh-CN/style.png" alt="字幕の表示とレイアウトのデモ"></a></td>
  </tr>
</table>

### 会議通訳

母語で話すと、翻訳した音声が相手に届きます。会議や音声通話で、双方の発言をリアルタイムに通訳します。

<table width="100%">
  <tr>
    <td width="50%" align="center" valign="top"><strong>▶ 中国語から英語へ</strong><br><a href="assets/readme-demos/zh-CN/meeting-out.mp4"><img src="assets/readme-demos/zh-CN/meeting-out.png" alt="中国語から英語へのデモ"></a></td>
    <td width="50%" align="center" valign="top"><strong>▶ 英語から中国語へ</strong><br><a href="assets/readme-demos/zh-CN/meeting-in.mp4"><img src="assets/readme-demos/zh-CN/meeting-in.png" alt="英語から中国語へのデモ"></a></td>
  </tr>
</table>

### ゲーム翻訳

リアルタイムのオンライン翻訳とオフライン翻訳に対応しています。プレイ中は Hook、OCR、クリップボードでセリフを翻訳できます。ゲームフォルダーを読み込めば、テキストを一括翻訳し、訳文を校正して翻訳版を書き出せます。

<table width="100%">
  <tr>
    <td width="50%" align="center" valign="top"><strong>▶ リアルタイムオンライン翻訳</strong><br><a href="assets/readme-demos/zh-CN/game-live.mp4"><img src="assets/readme-demos/zh-CN/game-live.png" alt="リアルタイムオンライン翻訳のデモ"></a></td>
    <td width="50%" align="center" valign="top"><strong>▶ オフライン翻訳</strong><br><a href="assets/readme-demos/zh-CN/game-offline.mp4"><img src="assets/readme-demos/zh-CN/game-offline.png" alt="オフライン翻訳のデモ"></a></td>
  </tr>
</table>

#### オフライン翻訳に対応するゲームエンジン

<table width="100%">
  <tr>
    <td width="33%"><img src="assets/readme-demos/engines/unity.svg" width="22" height="22" align="absmiddle" alt="">&nbsp; Unity</td>
    <td width="34%"><img src="assets/readme-demos/engines/unreal-engine.svg" width="22" height="22" align="absmiddle" alt="">&nbsp; Unreal Engine 4 / 5</td>
    <td width="33%"><img src="assets/readme-demos/engines/godot.svg" width="22" height="22" align="absmiddle" alt="">&nbsp; Godot 3 / 4</td>
  </tr>
  <tr>
    <td width="33%"><img src="assets/readme-demos/engines/wolf-rpg.png" width="22" height="22" align="absmiddle" alt="">&nbsp; WOLF RPG Editor</td>
    <td width="34%"><img src="assets/readme-demos/engines/smile-game-builder.jpg" width="22" height="22" align="absmiddle" alt="">&nbsp; SMILE GAME BUILDER</td>
    <td width="33%"><img src="assets/readme-demos/engines/rpg-developer-bakin.png" width="22" height="22" align="absmiddle" alt="">&nbsp; RPG Developer Bakin</td>
  </tr>
  <tr>
    <td width="33%"><img src="assets/readme-demos/engines/tyrano-builder.png" width="22" height="22" align="absmiddle" alt="">&nbsp; TyranoBuilder</td>
    <td width="34%"><img src="assets/readme-demos/engines/kirikiri.png" width="22" height="22" align="absmiddle" alt="">&nbsp; 吉里吉里</td>
    <td width="33%"><img src="assets/readme-demos/engines/renpy.png" width="22" height="22" align="absmiddle" alt="">&nbsp; Ren'Py</td>
  </tr>
  <tr>
    <td width="33%"><img src="assets/readme-demos/engines/visual-novel-maker.jpg" width="22" height="22" align="absmiddle" alt="">&nbsp; Visual Novel Maker</td>
    <td width="34%"><img src="assets/readme-demos/engines/choicescript.svg" width="22" height="22" align="absmiddle" alt="">&nbsp; ChoiceScript</td>
    <td width="33%"><img src="assets/readme-demos/engines/srpg-studio.ico" width="22" height="22" align="absmiddle" alt="">&nbsp; SRPG Studio</td>
  </tr>
  <tr>
    <td width="33%"><img src="assets/readme-demos/engines/rpg-maker-mz.ico" width="22" height="22" align="absmiddle" alt="">&nbsp; RPG Maker</td>
    <td width="34%"><img src="assets/readme-demos/engines/pixel-game-maker-mv.ico" width="22" height="22" align="absmiddle" alt="">&nbsp; Pixel Game Maker MV</td>
    <td width="33%"><img src="assets/readme-demos/engines/action-game-maker.svg" width="22" height="22" align="absmiddle" alt="">&nbsp; ACTION GAME MAKER</td>
  </tr>
  <tr>
    <td colspan="3">RPG Maker &emsp;
      <img src="assets/readme-demos/engines/rpg-maker-2000.png" width="16" height="16" align="absmiddle" alt="">&nbsp;2000&nbsp;/&nbsp;2003&emsp;
      <img src="assets/readme-demos/engines/rpg-maker-xp.png" width="16" height="16" align="absmiddle" alt="">&nbsp;XP&emsp;
      <img src="assets/readme-demos/engines/rpg-maker-vx.ico" width="16" height="16" align="absmiddle" alt="">&nbsp;VX&emsp;
      <img src="assets/readme-demos/engines/rpg-maker-vx-ace.ico" width="16" height="16" align="absmiddle" alt="">&nbsp;VX&nbsp;Ace&emsp;
      <img src="assets/readme-demos/engines/rpg-maker-mv.ico" width="16" height="16" align="absmiddle" alt="">&nbsp;MV&emsp;
      <img src="assets/readme-demos/engines/rpg-maker-mz.ico" width="16" height="16" align="absmiddle" alt="">&nbsp;MZ&emsp;
      <img src="assets/readme-demos/engines/rpg-maker-unite.jpg" width="16" height="16" align="absmiddle" alt="">&nbsp;Unite
    </td>
  </tr>
</table>

> 翻訳できるテキストの範囲は、ゲームのバージョンやリソースの格納形式によって異なります。

### ファイル翻訳

動画、録音、ドキュメント、漫画をドラッグ＆ドロップして翻訳できます。訳文を確認・編集してから、必要な形式で書き出せます。

<table width="100%">
  <tr>
    <td width="50%" align="center" valign="top"><strong>▶ 動画翻訳</strong><br><a href="assets/readme-demos/zh-CN/video.mp4"><img src="assets/readme-demos/zh-CN/video.png" alt="動画翻訳のデモ"></a></td>
    <td width="50%" align="center" valign="top"><strong>▶ 録音翻訳</strong><br><a href="assets/readme-demos/zh-CN/audio.mp4"><img src="assets/readme-demos/zh-CN/audio.png" alt="録音翻訳のデモ"></a></td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top"><strong>▶ ドキュメント翻訳</strong><br><a href="assets/readme-demos/zh-CN/document.mp4"><img src="assets/readme-demos/zh-CN/document.png" alt="ドキュメント翻訳のデモ"></a></td>
    <td width="50%" align="center" valign="top"><strong>▶ 漫画翻訳</strong><br><a href="assets/readme-demos/zh-CN/comic.mp4"><img src="assets/readme-demos/zh-CN/comic.png" alt="漫画翻訳のデモ"></a></td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top"><strong>▶ 字幕の翻訳と校正</strong><br><a href="assets/readme-demos/zh-CN/subtitle.mp4"><img src="assets/readme-demos/zh-CN/subtitle.png" alt="字幕の翻訳と校正のデモ"></a></td>
    <td width="50%" align="center" valign="top"><strong>▶ 動画の吹き替え</strong><br><a href="assets/readme-demos/zh-CN/dub.mp4"><img src="assets/readme-demos/zh-CN/dub.png" alt="動画の吹き替えのデモ"></a></td>
  </tr>
</table>

#### 対応ファイル形式

| 種類 | 読み込み | 書き出し |
| :--- | :--- | :--- |
| 動画 | MP4、MKV、MOV、AVI、WebM、FLV、M4V、MPEG、MPG、TS、WMV | MP4、MKV、MOV |
| 録音 | MP3、WAV、M4A、AAC、FLAC、OGG、Opus、WMA、AIFF、WebM、AMR | TXT、SRT、VTT、Markdown |
| 字幕 | SRT、VTT、ASS、SSA、SBV、LRC | SRT、VTT、ASS、SSA、SBV、LRC、TXT |
| ドキュメント | PDF、DOCX、XLSX、PPTX、ODT、ODS、ODP、EPUB、RTF | 元の形式または TXT |
| テキスト | TXT、Markdown、CSV、TSV、HTML、XML、JSON、YAML、PO、XLIFF、TeX など | 元の形式または TXT |
| 漫画 | 画像、画像フォルダー、PDF、ZIP、CBZ、EPUB、MOBI、AZW、AZW3 | PNG、JPG、ZIP、CBZ、PDF、JSON、LabelPlus |

### 画面翻訳

画面上の文字を範囲選択すると、その位置に訳文が表示されます。連続翻訳を有効にすると、文字が変わるたびに訳文も更新されます。

<table width="100%">
  <tr>
    <td width="50%" align="center" valign="top"><strong>▶ 範囲選択翻訳</strong><br><a href="assets/readme-demos/zh-CN/screen.mp4"><img src="assets/readme-demos/zh-CN/screen.png" alt="範囲選択翻訳のデモ"></a></td>
    <td width="50%" align="center" valign="top"><strong>▶ 連続翻訳</strong><br><a href="assets/readme-demos/zh-CN/continuous.mp4"><img src="assets/readme-demos/zh-CN/continuous.png" alt="連続翻訳のデモ"></a></td>
  </tr>
</table>

### 同時通訳の履歴

録音を再生しながら原文と訳文の字幕を編集できます。AI で議事録や決定事項、ToDo をまとめたり、テキストや字幕ファイルに書き出したりできます。

<table width="100%">
  <tr>
    <td width="50%" align="center" valign="top"><strong>▶ 録音の再生と字幕編集</strong><br><a href="assets/readme-demos/zh-CN/records.mp4"><img src="assets/readme-demos/zh-CN/records.png" alt="録音の再生と字幕編集のデモ"></a></td>
    <td width="50%" align="center" valign="top"><strong>▶ AI 議事録</strong><br><a href="assets/readme-demos/zh-CN/minutes.mp4"><img src="assets/readme-demos/zh-CN/minutes.png" alt="AI 議事録のデモ"></a></td>
  </tr>
</table>

### ブラウザー拡張機能

Web ページの対訳表示、選択した文章の翻訳、動画の二言語字幕、ドキュメントの対訳表示に対応しています。拡張機能からオンライン翻訳サービスを直接利用するほか、デスクトップアプリに接続してローカルモデルを使えます。

<table width="100%">
  <tr>
    <td width="50%" align="center" valign="top"><strong>▶ Web ページ翻訳</strong><br><a href="assets/readme-demos/zh-CN/web.mp4"><img src="assets/readme-demos/zh-CN/web.png" alt="Web ページ翻訳のデモ"></a></td>
    <td width="50%" align="center" valign="top"><strong>▶ 選択テキストの翻訳</strong><br><a href="assets/readme-demos/zh-CN/select.mp4"><img src="assets/readme-demos/zh-CN/select.png" alt="選択テキストの翻訳のデモ"></a></td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top"><strong>▶ 動画字幕</strong><br><a href="assets/readme-demos/zh-CN/browser-video.mp4"><img src="assets/readme-demos/zh-CN/browser-video.png" alt="動画字幕のデモ"></a></td>
    <td width="50%" align="center" valign="top"><strong>▶ ドキュメント翻訳</strong><br><a href="assets/readme-demos/zh-CN/browserpdf.mp4"><img src="assets/readme-demos/zh-CN/browserpdf.png" alt="ドキュメント翻訳のデモ"></a></td>
  </tr>
</table>

## 仕組み

```mermaid
flowchart LR
    Config("設定と認証情報")
    Local("ローカルモデル")
    UI("React フロントエンド") -->|操作| Host("Tauri ホスト")
    Host -->|コマンド| Core("Rust コア")
    Core -->|機能別| Gateway("モデルゲートウェイ")
    Core -.->|読み書き| Config
    Core -.->|取得 / 出力| IO("プラットフォーム入出力")
    Gateway -->|端末内| Local
    Gateway -->|認証済み接続先| Remote("リモートモデル")

    classDef frontend fill:#e8f5fa,stroke:#0085a3,color:#153647
    classDef core fill:#e7f6f1,stroke:#008c79,color:#153b33
    classDef config fill:#f1edfb,stroke:#7956bb,color:#352458
    classDef external fill:#fdf1e6,stroke:#b9651e,color:#542a12
    class UI,Host frontend
    class Core,Gateway,Local core
    class Config config
    class IO,Remote external
```

| 項目 | 対応内容 |
| :--- | :--- |
| **ローカルモデル** | [インポート可能なモデルリソース 375 件](src/shared/model-import-catalog.json)（音声認識 77 件、翻訳 199 件、音声合成 59 件、画像処理 40 件）。独自のモデルもインポートできます。 |
| **クラウドサービス** | Alibaba Cloud、OpenAI、Anthropic、Gemini、DeepSeek、MiniMax、Xiaomi MiMo、Microsoft Translator、Google 翻訳、Index Translate など |
| **外部接続** | OpenAI 互換 API、Anthropic Messages、Ollama など |
| **実行環境** | CPU、CUDA、DirectML、Vulkan など |
| **対応プラットフォーム** | Windows、macOS、Linux、Chrome、Edge、Firefox |
| **プライバシー** | ローカルモデルの推論は端末上で行われます。クラウドを利用する場合、処理対象のデータは選択したサービスに送信されます。 |

> リソース数には精度、量子化方式、実行形式が異なるモデルも含みます。対応言語やハードウェアアクセラレーションは、モデルや実行環境によって異なります。

## 機能比較

デスクトップアプリではすべての翻訳ツールとローカルモデル管理機能を利用できます。拡張機能は単独でも動作し、デスクトップアプリ経由でローカルモデルも使えます。

| 機能 | デスクトップアプリ | ブラウザー拡張機能 |
| :--- | :---: | :---: |
| 音声入力 | ✓ | — |
| AI アシスタント | ✓ | — |
| リアルタイム翻訳 | ✓ | ✓ |
| 会議通訳 | ✓ | — |
| ゲーム翻訳 | ✓ | — |
| 動画字幕 | ✓ | ✓ |
| 録音翻訳 | ✓ | — |
| ドキュメント翻訳 | ✓ | ✓ |
| 漫画翻訳 | ✓ | — |
| 画面翻訳 | ✓ | — |
| Web ページ翻訳 | — | ✓ |
| 選択テキストの翻訳 | — | ✓ |
| ローカルモデル | ✓ | デスクトップアプリ経由 |
| クラウドサービス | ✓ | ✓ |
| カスタム API | ✓ | ✓ |
| 用語集 | ✓ | ✓ |

> 利用できる機能は OS、ブラウザー、モデルによって異なります。ゲームの Hook 機能は Windows 専用です。

## ソースからビルド

```bash
git clone https://github.com/CerealAxis/Nola-Translator.git
cd Nola-Translator
npm ci
npm run dev        # 開発環境を起動
npm run build      # デスクトップアプリをビルド

npm run dist:win   # Windows
npm run dist:mac   # macOS
npm run dist:linux # Linux
```

ブラウザー拡張機能の開発・ビルド手順は、別リポジトリの [Nola Extension](https://github.com/CerealAxis/Nola-Extension) をご覧ください。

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
