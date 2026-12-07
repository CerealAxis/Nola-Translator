---
description: "为 Chrome、Edge 或 Firefox 安装 Nola 扩展，翻译网页和已有字幕，或连接桌面端生成实时字幕。"
---

# 浏览器扩展

Nola 扩展可翻译网页、已有的视频字幕，也能听视频说了什么，再生成字幕。桌面端在 **浏览器扩展 → 下载扩展** 提供下载入口。

## 安装扩展

### Chrome 和 Edge

<div class="doc-steps">

1. **下载并解压**

   在 Nola 的 **浏览器扩展 → 下载扩展** 下载对应的 ZIP，解压到文件夹。

2. **加载扩展**

   打开 `chrome://extensions` 或 `edge://extensions`，开启 **开发人员模式**，加载含有 `manifest.json` 的解压文件夹。

</div>

### Firefox

使用 ZIP 时，在地址栏打开 `about:debugging`，进入 **此 Firefox**，点 **临时载入附加组件** 并选 ZIP。重启后需要重新载入。正式签名版可直接按浏览器提示安装。

![桌面端为 Chrome、Edge 和 Firefox 提供的下载扩展入口](/docs-image/zh-CN/features/browser-captions/extension-download-entry.jpg)

## 翻译网页

<div class="doc-steps">

1. **打开扩展**

   在浏览器工具栏点 Nola 图标。第一次使用某个网站时，按提示允许扩展访问该页。

2. **选择译文和服务**

   选译文语言。要换翻译服务，在 **API 连接** 里选择。

3. **翻译此页**

   点击 **翻译此页**。想保留原文时打开双语显示，想恢复原网页时用还原。

</div>

## 翻译字幕

<div class="doc-steps">

1. **开启原字幕**

   在播放器里选一条已有字幕。

2. **翻译字幕**

   在 Nola 扩展里点 **翻译已有字幕**，播放视频查看译文。

</div>

## 实时字幕

<div class="doc-steps">

1. **连接 Nola**

   保持桌面应用打开。在 **浏览器扩展** 里打开 **启用扩展** 和对应浏览器的 **允许连接**。在扩展的 **实时翻译服务** 里选 Nola。

2. **开启字幕**

   打开视频，在扩展中点 **开启实时翻译**。播放器显示 **Nola 字幕** 时，也可以从那里打开。

3. **选择声音**

   Chrome 或 Edge 可以选 **标签页音频**，再分享当前标签页及音频。Firefox 使用系统音频时，选正在播放视频的设备。

</div>
