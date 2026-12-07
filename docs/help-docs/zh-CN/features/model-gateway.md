---
description: "启动所需的本地模型，或通过对外 API 将识别、翻译和语音合成能力接入其他应用。"
---

# 模型网关

下载本地模型后，在 **模型网关** 启动它。比如，要用本地模型做双语字幕，在这里选一个语音识别模型和一个文本翻译模型。屏幕翻译还要在这里启动 OCR。

## 启动模型

<div class="doc-steps">

1. **打开模型网关**

   从左侧打开 **模型网关**。

2. **选择模型**

   在你要用的项目里选模型。同传选语音识别和文本翻译，屏幕翻译选 OCR 和文本翻译。列表里没有模型时，在[模型管理](../getting-started/model-management#local)下载。

3. **启动**

   点 **启动**。回到同传或其他翻译功能，就可以选择刚启动的本地模型。

</div>

![模型网关已启动，翻译和本地对话模型显示已就绪](/docs-image/zh-CN/features/model-gateway/local-model-selection.jpg)

## 对外接口

<div class="doc-steps">

1. **打开 API**

   打开 **对外 API**，点 **启动**。只在本机用时，选择本机监听。

2. **配置软件**

   从网关复制下面三项，在需要接入 Nola 的软件里填写。

</div>

| 网关里的值 | 填到哪里 |
| --- | --- |
| **服务地址** | 对方软件的接口地址。使用网关给出的示例。 |
| **API 密钥** | 对方软件的 API Key。 |
| **API 模型 ID** | 对方软件的模型字段。要用识别、翻译还是合成，就复制对应的一项。 |

![对外 API 的本机地址、隐藏密钥和 MT 连接示例](/docs-image/zh-CN/features/model-gateway/api-connection-example.jpg)
