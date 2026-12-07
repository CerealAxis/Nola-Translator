---
description: "啟動本地模型，或透過對外 API 將識別、翻譯及語音合成接入其他應用程式。"
---

# 模型閘道

下載本地模型後，在 **模型閘道** 啟動它。比如，要用本地模型做雙語字幕，在這裏選一個語音識別模型和一個文字翻譯模型。屏幕翻譯還要在這裏啟動 OCR。

## 啟動模型 {#start-models}

<div class="doc-steps">

1. **打開模型閘道**

   從左側打開 **模型閘道**。

2. **選擇模型**

   在你要用的項目裏選模型。同傳選語音識別和文字翻譯，屏幕翻譯選 OCR 和文字翻譯。列表裏沒有模型時，在[模型管理](../getting-started/model-management#local)下載。

3. **啟動**

   點 **啟動**。回到同傳或其他翻譯功能，就可以選擇剛啟動的本地模型。

</div>

![模型閘道已啟動，翻譯和本地對話模型顯示已就緒](/docs-image/zh-HK/features/model-gateway/local-model-selection.jpg)

## 對外接口

<div class="doc-steps">

1. **打開 API**

   打開 **對外 API**，點 **啟動**。只在本機用時，選擇本機監聽。

2. **配置軟件**

   從網關複製下面三項，在需要接入 Nola 的軟件裏填寫。

</div>

| 網關裏的值 | 填到哪裏 |
| --- | --- |
| **服務地址** | 對方軟件的接口地址。使用網關給出的示例。 |
| **API 密鑰** | 對方軟件的 API Key。 |
| **API 模型 ID** | 對方軟件的模型字段。要用識別、翻譯還是合成，就複製對應的一項。 |

![對外 API 的本機地址、隱藏密鑰和 MT 連接示例](/docs-image/zh-HK/features/model-gateway/api-connection-example.jpg)

截圖顯示簡體中文介面。
