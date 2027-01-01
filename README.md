# docker-image-futuopend

繁體中文 | [简体中文](./README.zh-CN.md) | [English](./README.en.md)

[![Build](https://github.com/felaray/docker-image-futuopend/actions/workflows/docker.yml/badge.svg?branch=master)](https://github.com/felaray/docker-image-futuopend/actions/workflows/docker.yml)

在 Docker 裡執行富途 OpenD，用瀏覽器就能登入，不用進容器下指令。

- **網頁登入**：帳密只填一次，登入成功後自動保存。
- **驗證碼**：圖形和簡訊驗證碼都在同一個網頁輸入。
- **保護帳號**：密碼錯誤時停止重試，避免用完剩餘的登入次數。

> [!WARNING]
> **中斷性更新（2027-01-01）：8000 埠從 WebSocket 改成網頁和 REST API，兩者不相容。**
> `latest` 和 `10.3.6308` 都已換成新版。如果你的程式會連 8000 埠，更新映像檔前請先修改。

| | 舊版 | 新版 |
|---|---|---|
| 查詢狀態 | WebSocket 送出 `STATUS` | `GET /status` |
| 得知需要驗證碼、已登入 | 伺服器主動推送 `REQUEST_CODE`、`CONNECTED` | 定期查詢 `GET /status` |
| 提交簡訊驗證碼 | WebSocket 送出 `VERIFY_CODE` | `POST /verification-code`，或在網頁輸入 |
| 開始登入 | WebSocket 送出 `INIT` | `POST /init` |
| 密碼錯誤 | 立刻重試 | 停止，等你重新輸入 |
| OpenD 意外退出 | 立刻重啟 | 等 5 秒起，逐次加長 |

**不受影響**：11111 埠的 OpenD API，以及原有的環境變數。只用富途 SDK 連 11111 的話，不用改程式。

需要舊版的話，請從[更新前的原始碼](https://github.com/felaray/docker-image-futuopend/tree/df17ce4)自行建置。

## 快速開始

```sh
docker run -d --name FutuOpenD --restart unless-stopped \
  -p 8000:8000 \
  -p 127.0.0.1:11111:11111 \
  -v futu-login:/data \
  -v futu-opend:/root/.com.futunn.FutuOpenD \
  felaray/futuopend:latest
```

1. 打開 `http://主機:8000/`，輸入富途帳號和密碼。
2. 如果富途要求驗證碼，在同一頁輸入。
3. 顯示「已登入」後，就能用富途 SDK 連線：

```python
from futu import OpenQuoteContext

ctx = OpenQuoteContext(host="127.0.0.1", port=11111)
print(ctx.get_market_snapshot(["HK.00700"]))
ctx.close()
```

兩個 volume 分別保存登入資料和 OpenD 自己的資料，更新容器後不用重新輸入帳密。富途仍可能再次要求驗證碼。

## 安全須知

| 埠 | 內容 | 保護 |
|---|---|---|
| 11111 | OpenD API，**包含帳戶和交易功能** | 無 |
| 8000 | 登入頁和狀態 API | 無 |

- 兩個埠都不要對外公開。上面的範例只讓本機連到 11111。
- 密碼會在瀏覽器先轉成 MD5 再送出，也只保存 MD5。但它足以登入 OpenD，請當成密碼保護。
- **其他裝置或雲端程式只需要查價？** 請搭配 [docker-image-futuopend-gateway](https://github.com/felaray/docker-image-futuopend-gateway)。它只轉發行情和訂閱，並附上同時啟動兩者的 compose 檔。

## 常見狀況

**登入失敗（`LOGIN_FAILED`）**
先到富途 App 或官網確認帳密正確，再到登入頁重新輸入。頁面會顯示剩餘次數。

**改了富途密碼**
下次登入時會失敗並停止，到登入頁輸入新密碼即可。

**換帳號**
登入成功後設定頁會鎖定，要先刪除已保存的登入：

```sh
docker exec FutuOpenD rm /data/credentials.json
docker restart FutuOpenD
```

如果有設定帳密的環境變數，重啟後會改用環境變數登入。

**OpenD 意外退出**
會自動重啟，間隔從 5 秒開始加倍，最長 5 分鐘。連續登入失敗 3 次則會停止，可用 `POST /init` 再試。

## REST API

要自動化時才需要，一般使用登入頁就夠了。

| 請求 | 說明 |
|---|---|
| `GET /status` | 目前狀態 |
| `POST /setup` | 設定登入：`{"account":"...","password_md5":"..."}`，只有 `SETUP_REQUIRED` 或 `LOGIN_FAILED` 時可用 |
| `POST /verification-code` | 提交簡訊驗證碼：`{"code":"123456"}` |
| `GET /captcha.png` | 圖形驗證碼的圖片 |
| `POST /captcha` | 提交圖形驗證碼：`{"code":"abc123"}` |
| `POST /captcha/refresh` | 換一張圖 |
| `POST /init` | 用現有的帳密再次登入 |

```sh
$ curl http://localhost:8000/status
{"status":3,"state":"CONNECTED"}
```

| `status` | `state` | 意思 |
|---|---|---|
| -4 | `SETUP_REQUIRED` | 還沒有帳密 |
| -3 | `LOGIN_FAILED` | 登入失敗，已停止重試 |
| -2 | `CLOSED` | OpenD 已退出 |
| -1 | `ORIGIN` | 尚未啟動 |
| 0 | `INIT` | 登入中 |
| 1 | `REQUESTING_VERIFICATION_CODE` | 等待簡訊驗證碼 |
| 2 | `VERIFIYING_CODE` | 驗證中 |
| 3 | `CONNECTED` | 已登入 |
| 4 | `REQUESTING_GRAPHIC_CODE` | 等待圖形驗證碼 |

密碼被拒絕後，回應會多一個 `chances_left`，表示剩餘次數。

## 進階設定

一般使用不用設定。自動化部署，或想用環境變數登入時才需要。

<details>
<summary>環境變數</summary>

| 變數 | 預設 | 說明 |
|---|---|---|
| `FUTU_LOGIN_ACCOUNT` | 無 | 富途帳號。不設定就用網頁輸入 |
| `FUTU_LOGIN_PWD_MD5` | 無 | 密碼的 MD5，32 位小寫十六進位 |
| `FUTU_LOG_LEVEL` | `no` | OpenD 的日誌等級 |
| `FUTU_INIT_ON_START` | `yes` | 啟動容器時自動登入 |
| `FUTU_SUPERVISE_PROCESS` | `yes` | OpenD 退出後自動重啟 |

**網頁保存的登入優先於環境變數。**

其他變數通常保持預設：`FUTU_PORT`（`11111`）、`SERVER_PORT`（`8000`）、`FUTU_IP`（`0.0.0.0`）、`FUTU_CREDENTIALS_FILE`（`/data/credentials.json`）。要換對外的埠，改 `docker run -p` 即可。`FUTU_LANG` 請保留 `en`，登入狀態是靠英文訊息判斷的。

**產生 `FUTU_LOGIN_PWD_MD5`**

PowerShell：

```powershell
$p = Read-Host 'Password'; -join ([Security.Cryptography.MD5]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($p)) | ForEach-Object { $_.ToString('x2') }); Clear-Variable p
```

Linux：

```sh
read -rsp 'Password: ' p; echo; printf %s "$p" | md5sum | cut -d ' ' -f 1; unset p
```

不要用 `echo 密碼 | md5sum`，它會多算一個換行，導致登入失敗。

</details>

## 映像檔版本

| 標籤 | 來源 |
|---|---|
| `latest`、`10.14.7408` | `master` 分支 |
| `dev-latest`、`10.14.7408-dev` | `dev` 分支 |

`10.14.7408` 是 OpenD 的版本。映像檔只有 `linux/amd64`。變更內容請看 [CHANGELOG](./CHANGELOG.md)。

## 開發

```sh
docker build -t futuopend .
```

要換 OpenD 版本，加上 `--build-arg FUTU_VERSION=10.14.7408_Ubuntu18.04`。

```sh
npm install
npm test
```

測試使用模擬的 OpenD，不會連到富途。請在 Linux 或 macOS 執行，有些測試無法在 Windows 上通過。

## 致謝

本專案源自 [kaelzhang/docker-image-futuopend](https://github.com/kaelzhang/docker-image-futuopend)。
