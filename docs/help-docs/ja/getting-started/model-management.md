---
description: "機能に合うモデルを選び、ローカルモデルを起動するか、クラウドサービスとカスタム API を設定します。"
---

# モデル管理

**モデル管理 → モデルソース** を開き、分類を選びます。

## モデルの種類

| 種類 | 略称 | 例 |
| --- | --- | --- |
| 音声認識 | ASR | SenseVoiceSmall, Qwen3-ASR |
| テキスト翻訳 | MT | HY-MT3, Index-Translate |
| 音声合成 | TTS | Piper, Kokoro |
| 音声から音声への通訳 | S2S | Alibaba Cloud LiveTranslate |
| 文字認識 | OCR | PP-OCRv5 Mobile, Manga OCR |
| 対話 | LLM | Qwen3.5 |
| 漫画検出 | — | RT-DETR v2 |
| 画像修復 | — | LaMa Manga |

翻訳に対応する LLM は MT モデルとしても使えます。

## 機能別モデル {#by-feature}

### リアルタイム音声

| 機能 | 段階認識 | 直接認識 |
| --- | --- | --- |
| リアルタイム翻訳 | ASR + MT + TTS（任意） | S2S |
| フローティング字幕 | ASR + MT + TTS（任意） | S2S |
| 会議通訳 | ASR + MT + TTS | S2S |
| ブラウザーのリアルタイム字幕（デスクトップ） | ASR + MT | S2S |

### 画像とウェブ

| 機能 | モデル |
| --- | --- |
| 画面翻訳 | OCR + MT |
| ゲーム翻訳 | OCR モードは OCR + MT。HOOK と Unity は MT。 |
| 漫画翻訳 | 漫画検出 + OCR + MT。修復方法に合わせて画像修復モデルを選択。 |
| ウェブページ・既存字幕 | ブラウザー拡張機能で翻訳サービスを選択。 |

### ツール

| 機能 | 用途 | モデル |
| --- | --- | --- |
| ワークベンチ | 録音を文字起こし | ASR |
| ワークベンチ | テキストを翻訳 | MT / LLM |
| ワークベンチ | テキストを読み上げ | TTS |
| ワークベンチ | 対話 | LLM |
| 音色ライブラリ | 音色を試聴 | TTS |
| ゲートウェイ | モデルを起動 | 必要な機能に合わせて選択。 |

## ローカルモデル {#local}

Nola がパソコン上でモデルを実行します。対訳字幕には ASR と MT をダウンロードできます。

<div class="doc-steps">

1. **分類を選択**

   **モデルソース** で分類を選び、**追加** からローカルモデルのシリーズを選びます。日本語音声の認識なら SenseVoiceSmall が使えます。

2. **バージョンを選択**

   実行エンジンとモデルのバージョンを選びます。SenseVoiceSmall の CrispASR 版は CrispASR で動きます。エンジンの導入は[推論エンジン](./environment)を参照してください。

3. **ダウンロード**

   ダウンロード元を選び **インストール** を押します。進捗はダウンロード画面で確認できます。

4. **起動**

   **ゲートウェイ** で[モデルを起動](#start-models)してから、使う機能で選択します。

</div>

![ローカルモデルのエンジン、規模、バージョン、ダウンロード元](/docs-image/ja/getting-started/model-management/local-model-download.jpg)

## クラウドモデル {#cloud}

先に分類を選び、次にプロバイダーを選びます。同じプロバイダーの認識、翻訳、音声合成が別の分類に並ぶことがあります。

| 種類 | サービスの例 |
| --- | --- |
| 対話 | OpenAI Compatible, DeepSeek, Kimi |
| 音声認識 | Whisper (API), MiMo STT (API), MiniMax, Alibaba Cloud |
| テキスト翻訳 | Google Translate, Microsoft Translator, MyMemory, Index Translate |
| 音声合成 | Edge TTS, OpenAI TTS (API), MiMo TTS (API), MiniMax TTS (API) |
| 音声から音声への通訳 | Alibaba Cloud LiveTranslate |

<div class="doc-steps">

1. **プロバイダーを選択**

   該当する分類で **追加** を押します。例えば字幕の翻訳ならテキスト翻訳から Google Translate を選びます。

2. **接続を設定**

   **接続設定** の項目を入力します。API キー欄があれば提供元のキーを入力します。入力済みのエンドポイントは通常そのまま使えます。キー欄がないサービスではモデル設定に進みます。

3. **モデルを選択**

   追加済みモデルを確認します。**モデルを追加** でモデルを選ぶか入力します。対話サービスではモデル一覧を取得して選択できます。

4. **保存**

   モデルソースを追加し、使う機能で設定したモデルを選びます。

</div>

![クラウドモデルの接続設定とモデル一覧](/docs-image/ja/getting-started/model-management/cloud-source-settings.jpg)

## カスタム接続 {#custom}

<div class="doc-steps">

1. **ソースを追加**

   **モデルソース → 対話 → 追加** でカスタム接続を選びます。

2. **接続を設定**

   接続設定でエンドポイントと API キーを入力します。提供元が Chat Completions を使う場合は **OpenAI Chat Completions** を選びます。

3. **モデルを追加**

   **モデルを追加** を押して提供元のモデル ID を入力します。保存後、ワークベンチでモデルを選択します。

</div>

![カスタム接続の設定と API 形式](/docs-image/ja/getting-started/model-management/custom-api-settings.jpg)

![モデル追加画面のモデル ID](/docs-image/ja/getting-started/model-management/custom-model-id.jpg)

## モデルを起動 {#start-models}

<div class="doc-steps">

1. **モデルを選択**

   **ゲートウェイ** で必要なモデルを選びます。ローカルの対訳字幕なら ASR と MT を選びます。

2. **モデルを使う**

   **起動** を押し、使う機能に戻ってモデルを選びます。

</div>

## 漫画の画像修復 {#repair}

漫画エディターで修復方法を選びます。**LaMa Manga** を使う場合はモデル管理の画像修復からダウンロードします。**Telea** には OpenCV が必要です。吹き出しの背景が単色なら単色で塗りつぶせます。

スクリーンショットは簡体字中国語の画面です。
