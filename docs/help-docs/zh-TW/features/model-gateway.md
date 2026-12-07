---
description: "啟動本機模型，或透過對外 API 將辨識、翻譯與語音合成接入其他應用程式。"
---

# 模型閘道器

下載本機模型後，在 **模型閘道器** 啟動它。比如，要用本機模型做雙語字幕，在這裡選一個語音識別模型和一個文字翻譯模型。螢幕翻譯還要在這裡啟動 OCR。

## 啟動模型 {#start-models}

<div class="doc-steps">

1. **開啟模型閘道器**

   從左側開啟 **模型閘道器**。

2. **選擇模型**

   在你要用的專案裡選模型。同傳選語音識別和文字翻譯，螢幕翻譯選 OCR 和文字翻譯。列表裡沒有模型時，在[模型管理](../getting-started/model-management#local)下載。

3. **啟動**

   點 **啟動**。回到同傳或其他翻譯功能，就可以選擇剛啟動的本機模型。

</div>

![模型閘道器已啟動，翻譯和本地對話模型顯示已就緒](/docs-image/zh-TW/features/model-gateway/local-model-selection.jpg)

## 對外介面

<div class="doc-steps">

1. **開啟 API**

   開啟 **對外 API**，點 **啟動**。只在本機用時，選擇本機監聽。

2. **配置軟體**

   從閘道器複製下面三項，在需要接入 Nola 的軟體裡填寫。

</div>

| 閘道器裡的值 | 填到哪裡 |
| --- | --- |
| **服務地址** | 對方軟體的介面地址。使用閘道器給出的示例。 |
| **API 金鑰** | 對方軟體的 API Key。 |
| **API 模型 ID** | 對方軟體的模型欄位。要用識別、翻譯還是合成，就複製對應的一項。 |

![對外 API 的本機地址、隱藏金鑰和 MT 連線示例](/docs-image/zh-TW/features/model-gateway/api-connection-example.jpg)

畫面截圖使用簡體中文介面。
