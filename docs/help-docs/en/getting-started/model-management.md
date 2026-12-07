---
description: "Find the models each feature needs, start downloaded models, and configure cloud providers or custom APIs."
---

# Model Management

Open **Models → Model Sources** and select a category.

## Model Types

| Type | Code | Examples |
| --- | --- | --- |
| Speech recognition | ASR | SenseVoiceSmall, Qwen3-ASR |
| Text translation | MT | HY-MT3, Index-Translate |
| Speech synthesis | TTS | Piper, Kokoro |
| Speech-to-speech | S2S | Alibaba Cloud LiveTranslate |
| Text recognition | OCR | PP-OCRv5 Mobile, Manga OCR |
| Chat | LLM | Qwen3.5 |
| Comic detection | — | RT-DETR v2 |
| Inpainting | — | LaMa Manga |

An LLM that supports translation can also serve as the MT model.

## Models by Feature {#by-feature}

### Live Audio

| Feature | Cascaded | Direct |
| --- | --- | --- |
| Live translation | ASR + MT + optional TTS | S2S |
| Floating captions | ASR + MT + optional TTS | S2S |
| Meeting interpreting | ASR + MT + TTS | S2S |
| Live browser captions (desktop) | ASR + MT | S2S |

### Images and Web Pages

| Feature | Models |
| --- | --- |
| Screen translation | OCR + MT |
| Game translation | OCR mode: OCR + MT. HOOK or Unity: MT. |
| Comic translation | Comic detection + OCR + MT. Choose an inpainting model for the repair method. |
| Web pages and existing captions | Select a translation service in the browser extension. |

### Tools

| Feature | Task | Models |
| --- | --- | --- |
| Workbench | Transcribe recordings | ASR |
| Workbench | Translate text | MT / LLM |
| Workbench | Read text aloud | TTS |
| Workbench | Chat | LLM |
| Voice Library | Preview voices | TTS |
| Model Gateway | Start models | Choose models by capability. |

## Local Models {#local}

Nola downloads and runs local models on your computer. For bilingual captions you can download an ASR and an MT model.

<div class="doc-steps">

1. **Choose a category**

   Choose a category in **Model Sources**, click **Add**, and select a local model family. For Japanese audio, try SenseVoiceSmall under speech recognition.

2. **Choose a version**

   Select the engine and model build. SenseVoiceSmall’s CrispASR build uses CrispASR, for example. See [Inference Engines](./environment) for engine installation.

3. **Download**

   Select a download source and click **Install**. Check progress in **Download Center**.

4. **Start**

   [Start the model](#start-models) in **Model Gateway**, then select it in the feature you want to use.

</div>

![Local model engine, size, version, and download source](/docs-image/en/getting-started/model-management/local-model-download.jpg)

## Cloud Models {#cloud}

Choose a model category, then a provider. The same provider may offer separate services for recognition, translation, and speech synthesis.

| Type | Example services |
| --- | --- |
| Chat | OpenAI Compatible, DeepSeek, Kimi |
| Speech recognition | Whisper (API), MiMo STT (API), MiniMax, Alibaba Cloud |
| Text translation | Google Translate, Microsoft Translator, MyMemory, Index Translate |
| Speech synthesis | Edge TTS, OpenAI TTS (API), MiMo TTS (API), MiniMax TTS (API) |
| Speech-to-speech | Alibaba Cloud LiveTranslate |

<div class="doc-steps">

1. **Select a provider**

   Click **Add** in the relevant category. To translate subtitles, choose **Text Translation → Add → Google Translate**, for example.

2. **Enter connection details**

   Fill in the fields under **Connection Settings**. Copy the provider’s API key when requested. You can usually keep the default endpoint. Services without an API key field can be configured directly.

3. **Select a model**

   Review the defaults under **Added Models**. Click **Add Model** to choose or enter a model. Chat providers can also supply a list through **Fetch Models**.

4. **Save**

   Click **Add Model Source**, then select the model in the feature you want to use.

</div>

![Cloud model connection settings and added models](/docs-image/en/getting-started/model-management/cloud-source-settings.jpg)

## Custom Endpoints {#custom}

<div class="doc-steps">

1. **Add a source**

   Open **Model Sources → Chat → Add** and select **Custom Endpoint**.

2. **Set the protocol**

   Enter the endpoint and API key in **Connection Settings**, then match the **API Format** to the provider, such as **OpenAI Chat Completions**.

3. **Add a model**

   Click **Add Model** and enter the provider’s model ID. Save the source and choose the model in Workbench.

</div>

![Custom endpoint connection settings and API format](/docs-image/en/getting-started/model-management/custom-api-settings.jpg)

![Model ID field in Add Model](/docs-image/en/getting-started/model-management/custom-model-id.jpg)

## Start Models {#start-models}

<div class="doc-steps">

1. **Select models**

   Open **Model Gateway** and select the models you need, such as an ASR and an MT model for local bilingual captions.

2. **Use the models**

   Click **Start**, return to your feature, and select the models.

</div>

## Comic Inpainting {#repair}

Select the **Repair Method** in the comic editor. Download **LaMa Manga** from **Models → Inpainting** for LaMa Manga, or install OpenCV for **Telea**. Use a solid fill when the dialogue bubble has a flat background.

Screenshots show the Simplified Chinese interface.
