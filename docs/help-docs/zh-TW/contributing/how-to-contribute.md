---
description: "選擇任務、Fork 儲存庫、預覽並驗證修改，再送出 Pull Request。"
---

# 如何貢獻

> [!WARNING]
> 本文件仍在持續完善中，部分內容可能不完整、未驗證或暫未覆蓋最新實現。
> 如果你有興趣，歡迎提交 Pull Request 來完善本文件

本頁面向希望修正文件、補充截圖、驗證模型、修復問題或開發功能的貢獻者。流程按“確定任務、準備環境、Fork、修改、驗證、提交、稽核”展開，首次參與也可以從一個明確的小問題開始。

文件貢獻先閱讀[編寫規範](./writing-guidelines)，程式碼貢獻還需遵守根目錄 `AGENTS.md` 和 `DESIGN.MD`。

## 一、明確要解決的問題

| 貢獻型別 | 合適的材料 | 開始前重點 |
| --- | --- | --- |
| 文件修正 | 錯誤位置、正確行為和來源 | 是否已有同類說明 |
| 新教學或截圖 | 讀者任務、完整步驟及圖片來源 | 是否符合現有大綱 |
| 缺陷修復 | 最小復現、錯誤資訊和預期行為 | 是否已有 Issue／修復分支 |
| 新模型支援 | 官方模型卡、許可證、格式和能力依據 | 引擎是否實際支援 |
| 功能或架構調整 | 使用場景、行為變化和驗證方案 | 資料、協議和維護成本 |

明確錯字或失效連結可以直接修改。涉及新入口、結構、協議或記錄行為時，建議先在 [Issues](https://github.com/CerealAxis/Nola-Translator/issues)討論範圍，避免完成大量改動後才發現方向不符。

搜尋已有 Issue 和 Pull Request；發現重疊任務時，在對應討論中說明計劃。一個分支儘量處理一類問題，不混入無關格式化和依賴升級。

## 二、準備本地環境

### 1. 最小工具

文件修改需要 Git、Node.js 24、npm 11 和能編輯 Markdown 的工具。Python、模型和 GPU 只在對應程式碼或真實推理任務中需要，完整說明見[開發環境配置](../developers/development-setup)。

在 PowerShell 中檢查：

```powershell
git --version
node --version
npm --version
```

### 2. 配置Github和SSH

專案託管在 GitHub 上。為了能夠克隆倉庫、推送分支和提交 Pull Request，你需要先準備好 GitHub 賬號，並配置 SSH 金鑰。

如果你尚未配置 SSH，可以參考 GitHub 官方文件：

[將新的 SSH 金鑰新增到 GitHub 帳戶](https://docs.github.com/zh/authentication/connecting-to-github-with-ssh/adding-a-new-ssh-key-to-your-github-account)

配置完成後，可以使用以下命令測試 SSH 是否可用：

```powershell
ssh -T git@github.com
```

## 三、Fork 並克隆倉庫

開啟[專案倉庫](https://github.com/CerealAxis/Nola-Translator)，點選 Fork，在自己的賬戶下建立副本。

```powershell
git clone https://github.com/YOUR_USERNAME/Nola-Translator.git
cd Nola-Translator
git remote add upstream https://github.com/CerealAxis/Nola-Translator.git
git remote -v
```

正常情況下，你應該能看到 `origin` 指向自己的 `Fork`，`upstream` 指向`Nola Translator` 的原倉庫。

克隆完成後，可以使用你習慣的編輯器或 IDE 開啟專案目錄。之後的安裝依賴、啟動開發伺服器、編輯文件等操作，都可以在 IDE 內建終端中完成。

## 四、安裝依賴並啟動預覽

### 1. 文件任務

在倉庫根目錄執行：

```powershell
npm ci
npm --prefix docs ci
npm run docs:dev
```

啟動成功後，終端會顯示本地預覽地址。開啟該地址後，你就可以在瀏覽器中檢視文件站點。

修改文件時，開發伺服器通常會自動重新整理頁面。建議一邊編輯，一邊在瀏覽器中檢查最終顯示效果。

### 2. 桌面程式碼任務

按[開發環境配置](../developers/development-setup)啟動 Electron。

## 五、修改文件與截圖

### 1. 確定檔案位置

說明文件位於 `docs/help-docs/`，簡體中文頁面放在 `zh-CN/`，其他語言分別放在 `en/`、`ja/`、`ko/`、`zh-HK/`、`zh-TW/`。設計系統獨立放在 `docs/design-system/`。

| 內容 | 位置 |
| --- | --- |
| 入門配置 | `getting-started/` |
| 功能操作 | `features/` |
| 排錯與反饋 | `troubleshooting/` |
| 貢獻與寫作 | `contributing/` |
| 開發和契約 | `developers/` |
| 使用與隱私說明 | `legal/` |

優先沿用現有頁面，檔名採用有意義的小寫連字元。每頁一個一級標題，按真實任務順序寫清前置、選項、結果和失敗處理。

### 2. 截圖與來源

寫入文件前，將圖片複製到 `docs/public/docs-image/zh-CN/{文档分类}/{文章名}/`，使用描述性檔名，並從 `/docs-image/` 引用。

### 3. 檢查導航

側欄來自頁面與目錄結構。改名或新增頁面後檢查入口頁、相鄰連結、錨點及分類位置。


## 六、檢查差異並提交

在倉庫根目錄檢視：

```powershell
git diff --check
git diff --stat
git diff
git status --porcelain -uall
```

排除真實憑據、日誌、模型、快取、構建產物和無關 IDE 檔案。暫存時選擇本次檔案，避免在工作區混有其他改動時直接把全部檔案提交。

提交資訊格式為 `<type>[optional scope][!]: <description>`，描述使用英文、祈使語氣、小寫開頭且不加句號。例如：

```text
docs(zh-CN): document audio setup and verification
```

可用型別包括 `feat`、`fix`、`docs`、`style`、`refactor`、`perf`、`test`、`build`、`ci`、`chore`。破壞性變更使用 `!` 並解釋影響。

## 七、推送並建立 Pull Request

確認提交內容後，把當前工作分支推送到自己的 Fork，例如：

```powershell
git push -u origin codex/docs-audio-setup
```

GPG 簽名配置見[對應指南](../developers/gpg-signing)，原則上所有的 Pull Request 都需要 GPG 簽名，否則不予接受。

## 八、回應稽核與保持分支可用

根據意見修改原分支並補充驗證。只需繼續推送即可更新同一個 PR，通常不必為每輪修改新建 PR。

需要同步上游時，先檢查工作區，再依據團隊約定選擇合併或變基。變基會改寫提交，已被他人使用的分支不要直接強推；遇到衝突逐項理解雙方意圖，不整檔案選擇一邊來省略判斷。

稽核範圍改變時同步更新 PR 標題和描述，移除過時截圖與說明。維護者可能要求縮小範圍或補充證據，提出貢獻不等於保證合併時限。

## 九、獲取幫助

遇到問題時，可以透過以下方式獲取幫助：

* 在 [GitHub Issues](https://github.com/CerealAxis/Nola-Translator/issues) 提問。
* 在 Pull Request 中說明遇到的問題，等待維護者協助。

感謝你為 Nola Translator 文件站點做出的貢獻！
