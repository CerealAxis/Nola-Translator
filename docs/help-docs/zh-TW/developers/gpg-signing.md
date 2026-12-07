---
description: "在 Windows 設定 GPG 提交簽署，並在本機及 GitHub 驗證。"
---

# GPG 簽名配置

> [!WARNING]
> 本文件仍在持續完善中，部分內容可能不完整、未驗證或暫未覆蓋最新實現。
> 如果你有興趣，歡迎提交 Pull Request 來完善本文件

GPG 可以為 Git 提交新增數字簽名，幫助驗證提交由對應金鑰持有者簽署。GitHub 在滿足公鑰和身份關聯等條件後顯示 `Verified`。

## 一、背景

| 資訊 | 用途 | 是否可公開 |
| --- | --- | --- |
| GPG 公鑰 | 驗證簽名、登記到 GitHub | 可以，但注意其中的身份資訊 |
| GPG 私鑰與口令 | 建立簽名、保護金鑰 | 不可公開 |
| SSH 倉庫認證金鑰 | 克隆或推送時向 GitHub 認證 | 公鑰可登記，私鑰不可公開 |

已經能透過 SSH 推送，不代表 Git 已設定 GPG 簽名。反過來，配置 GPG 也不會自動解決 HTTPS 或 SSH 的推送認證。

## 二、安裝工具

本專案桌面開發以 Windows 為主。訪問 [GnuPG 官方下載頁](https://gnupg.org/download/)，選擇可信的 Windows 分發，例如包含圖形介面的 Gpg4win 或所需命令列版本，按其安裝說明完成。

安裝後重新開啟 PowerShell，檢查：

```powershell
git --version
gpg --version
Get-Command gpg
```

找不到 `gpg` 時先檢查安裝和 PATH，必要時重開終端。機器上有多個版本時，記錄實際路徑，避免金鑰在一個程式中生成、Git 卻呼叫另一個環境。

## 三、確認是否已有可用金鑰

```powershell
gpg --list-secret-keys --keyid-format=long
```

這裡列出有私鑰的身份。只有公鑰不能簽名。已有未過期、可用於簽名且屬於本人控制的金鑰時，可以複用，不必每次貢獻都生成一套。

輸出中的 `sec` 表示主金鑰，`ssb` 表示子金鑰；`[S]` 代表簽名能力。

## 四、生成新金鑰

執行：

```powershell
gpg --full-generate-key
```

### 1. 演算法與用途

選單編號隨版本不同，按文字選擇 GnuPG 和 GitHub 支援、具備簽名能力的演算法。可以使用支援簽名的現代橢圓曲線方案，或相應 RSA 方案；不要照抄他人截圖中的選單數字後不檢查結果。

專案不在此規定唯一演算法。生成後必須確認有可用簽名能力，不能誤選僅加密用途。

### 2. 有效期

按個人金鑰管理計劃選擇有效期，例如 `1y` 表示一年。設定有效期後應安排續期或更換；選擇永不過期也不意味著洩露風險消失。

有效期與金鑰撤銷不同，洩露時應及時撤銷，不能只等自然過期。

### 3. 身份資訊

填寫可識別的名稱和 GitHub 已驗證郵箱。需要隱藏真實郵箱時，可以使用 GitHub 提供的 `noreply` 地址，並同步設定提交郵箱。

檢查當前倉庫使用的郵箱：

```powershell
git config --get user.email
```

GPG 身份郵箱、提交郵箱和 GitHub 賬戶關聯不一致時，可能出現簽名有效但網頁未顯示已驗證的情況。

### 4. 保護口令與備份

為私鑰設定保護口令。口令視窗可能由圖形程式彈出，不顯示終端字元不代表沒有輸入。

私鑰備份、保護口令和撤銷證書應安全儲存，不能放進專案、雲端公開目錄或 Issue。不要為協助排錯把整個 GPG 使用者目錄發給他人。

## 五、匯出並登記公鑰

先檢查完整指紋：

```powershell
gpg --list-secret-keys --keyid-format=long
gpg --fingerprint
```

將以下 `YOUR_KEY_FINGERPRINT` 替換為目標金鑰的完整指紋，再匯出公鑰：

```powershell
gpg --armor --export YOUR_KEY_FINGERPRINT
```

複製 `BEGIN PGP PUBLIC KEY BLOCK` 至 `END PGP PUBLIC KEY BLOCK` 的完整公鑰內容。進入 GitHub“Settings → SSH and GPG keys → New GPG key”，貼上並登記。

不要把 `PRIVATE KEY BLOCK` 內容當公鑰上傳。若輸出為空，檢查指紋及當前 GPG 環境，不要直接換用匯出私鑰命令。

## 六、配置當前倉庫

在倉庫根目錄執行，替換郵箱和指紋：

```powershell
git config --local user.email "YOUR_VERIFIED_EMAIL"
git config --local gpg.format openpgp
git config --local user.signingkey YOUR_KEY_FINGERPRINT
git config --local commit.gpgsign true
```

`--local` 隻影響當前倉庫。需要全域性設定時應理解對其他倉庫的影響，不必為本專案強行改變所有專案。

有多個 GPG 程式時，可用 `git config --local gpg.program` 指向實際安裝路徑。完整路徑按本機 `Get-Command gpg` 結果填寫，不復制其他使用者的磁碟目錄。

檢查配置來源：

```powershell
git config --show-origin --get gpg.format
git config --show-origin --get user.signingkey
git config --show-origin --get commit.gpgsign
```

## 七、建立和驗證簽名提交

完成真實修改並檢查差異後再提交。啟用 `commit.gpgsign` 後普通提交會嘗試簽名，也可以對單次提交顯式使用 `-S`。使用 AI 助手時，先按專案規範確認英文提交資訊。

不需要為了測試簽名建立無意義空提交，也不要未經協調改寫已經共享的歷史。

提交後在倉庫根目錄執行：

```powershell
git log -1 --show-signature
git verify-commit HEAD
```

然後推送自己的工作分支，在 GitHub 檢視同一提交的簽名狀態。要核對提交雜湊，避免驗證的是本地新提交、網頁檢視的卻是舊提交。

## 八、常見問題

### `gpg failed to sign the data`

檢查私鑰是否存在、有效期、所選指紋、Git 實際呼叫程式及口令視窗。圖形編輯器可能沒有開啟口令提示，也可能使用了不同 PATH，先在同一終端驗證工具來源。

### 本地有效，GitHub 未驗證

檢查公鑰是否登記、提交郵箱是否屬於該金鑰並與賬戶關聯。不要透過關閉郵箱隱私保護來掩蓋配置錯誤；可以使用已關聯的 `noreply` 郵箱。

### 只有公鑰或顯示未知公鑰

本機只有公鑰時不能簽名；驗證他人提交時缺少對應公鑰，則不能僅憑“未知公鑰”判斷對方簽名偽造。先取得可信公鑰並核對指紋。

### 金鑰過期、丟失或洩露

過期應按計劃續期並更新平臺登記；丟失私鑰需要使用備份或新金鑰。洩露時優先撤銷舊金鑰、登記新公鑰並檢查使用範圍，不繼續用同一私鑰簽署。

撤銷舊金鑰不意味著可以隨意重寫所有歷史提交。歷史處理應結合實際影響與維護者溝通。

## 九、後續維護

記錄金鑰的用途和到期時間，定期確認備份可恢復。換電腦時只在可信環境匯入私鑰；倉庫複製不應包含私鑰備份。

準備改用 SSH 提交簽名時，應顯式調整 `gpg.format` 和簽名鍵，不能把公鑰檔案路徑直接放進仍使用 OpenPGP 的配置中。
