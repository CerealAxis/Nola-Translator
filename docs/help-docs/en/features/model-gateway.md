---
description: "Start local models and expose recognition, translation, or speech synthesis to other apps through the API."
---

# Model Gateway

Start downloaded models in **Model Gateway**. Bilingual captions need speech recognition and text translation. Screen translation also needs OCR.

## Start models

<div class="doc-steps">

1. **Open the gateway**

   Select **Model Gateway** in the sidebar.

2. **Choose models**

   Select the models for your task. Use ASR and MT for live translation, or OCR and MT for screen translation. Download any missing models in [Models](../getting-started/model-management#local).

3. **Start**

   Select **Start**. The running models become available in your translation tools.

</div>

![Running gateway and ready local models](/docs-image/en/features/model-gateway/local-model-selection.jpg)

## External API

<div class="doc-steps">

1. **Start the API**

   Open **External API** and select **Start**. To connect apps on this computer, select the local listening address.

2. **Connect your app**

   Copy the values below into the corresponding fields in the app.

</div>

| Gateway value | App field |
| --- | --- |
| **Service address** | API URL. Use the example from the gateway. |
| **API key** | API Key. |
| **API model ID** | Model field. Copy the ID for recognition, translation, or speech synthesis. |

![Local address, hidden API key, and MT connection example](/docs-image/en/features/model-gateway/api-connection-example.jpg)

Screenshots show the Simplified Chinese interface.
