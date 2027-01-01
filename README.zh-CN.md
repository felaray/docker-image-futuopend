# docker-image-futuopend

[繁體中文](./README.md) | 简体中文 | [English](./README.en.md)

[![Build](https://github.com/felaray/docker-image-futuopend/actions/workflows/docker.yml/badge.svg?branch=master)](https://github.com/felaray/docker-image-futuopend/actions/workflows/docker.yml)

在 Docker 里运行富途 OpenD，用浏览器就能登录，不用进容器执行命令。

- **网页登录**：账号密码只填一次，登录成功后自动保存。
- **验证码**：图形和短信验证码都在同一个网页输入。
- **保护账号**：密码错误时停止重试，避免用完剩余的登录次数。

> [!WARNING]
> **不兼容更新（2027-01-01）：8000 端口从 WebSocket 改成网页和 REST API，两者不兼容。**
> `latest` 和 `10.3.6308` 都已换成新版。如果你的程序会连接 8000 端口，更新镜像前请先修改。

| | 旧版 | 新版 |
|---|---|---|
| 查询状态 | WebSocket 发送 `STATUS` | `GET /status` |
| 得知需要验证码、已登录 | 服务器主动推送 `REQUEST_CODE`、`CONNECTED` | 定期查询 `GET /status` |
| 提交短信验证码 | WebSocket 发送 `VERIFY_CODE` | `POST /verification-code`，或在网页输入 |
| 开始登录 | WebSocket 发送 `INIT` | `POST /init` |
| 密码错误 | 立刻重试 | 停止，等你重新输入 |
| OpenD 意外退出 | 立刻重启 | 等 5 秒起，逐次加长 |

**不受影响**：11111 端口的 OpenD API，以及原有的环境变量。只用富途 SDK 连接 11111 的话，不用改程序。

需要旧版的话，请从[更新前的源代码](https://github.com/felaray/docker-image-futuopend/tree/df17ce4)自行构建。

## 快速开始

```sh
docker run -d --name FutuOpenD --restart unless-stopped \
  -p 8000:8000 \
  -p 127.0.0.1:11111:11111 \
  -v futu-login:/data \
  -v futu-opend:/root/.com.futunn.FutuOpenD \
  felaray/futuopend:latest
```

1. 打开 `http://主机:8000/`，输入富途账号和密码。
2. 如果富途要求验证码，在同一页输入。
3. 显示“已登入”后，就能用富途 SDK 连接（登录页的界面是繁体中文）：

```python
from futu import OpenQuoteContext

ctx = OpenQuoteContext(host="127.0.0.1", port=11111)
print(ctx.get_market_snapshot(["HK.00700"]))
ctx.close()
```

两个 volume 分别保存登录信息和 OpenD 自己的数据，更新容器后不用重新输入账号密码。富途仍可能再次要求验证码。

## 安全须知

| 端口 | 内容 | 保护 |
|---|---|---|
| 11111 | OpenD API，**包含账户和交易功能** | 无 |
| 8000 | 登录页和状态 API | 无 |

- 两个端口都不要对外公开。上面的示例只让本机连接 11111。
- 密码会在浏览器先转成 MD5 再发送，也只保存 MD5。但它足以登录 OpenD，请当成密码保护。
- **其他设备或云端程序只需要行情？** 请搭配 [docker-image-futuopend-gateway](https://github.com/felaray/docker-image-futuopend-gateway)。它只转发行情和订阅，并附上同时启动两者的 compose 文件。

## 常见情况

**登录失败（`LOGIN_FAILED`）**
先到富途 App 或官网确认账号密码正确，再到登录页重新输入。页面会显示剩余次数。

**改了富途密码**
下次登录时会失败并停止，到登录页输入新密码即可。

**换账号**
登录成功后设置页会锁定，要先删除已保存的登录信息：

```sh
docker exec FutuOpenD rm /data/credentials.json
docker restart FutuOpenD
```

如果设置了账号密码的环境变量，重启后会改用环境变量登录。

**OpenD 意外退出**
会自动重启，间隔从 5 秒开始加倍，最长 5 分钟。连续登录失败 3 次则会停止，可用 `POST /init` 再试。

## REST API

需要自动化时才用得到，一般使用登录页就够了。

| 请求 | 说明 |
|---|---|
| `GET /status` | 当前状态 |
| `POST /setup` | 设置登录：`{"account":"...","password_md5":"..."}`，只有 `SETUP_REQUIRED` 或 `LOGIN_FAILED` 时可用 |
| `POST /verification-code` | 提交短信验证码：`{"code":"123456"}` |
| `GET /captcha.png` | 图形验证码的图片 |
| `POST /captcha` | 提交图形验证码：`{"code":"abc123"}` |
| `POST /captcha/refresh` | 换一张图 |
| `POST /init` | 用现有的账号密码再次登录 |

```sh
$ curl http://localhost:8000/status
{"status":3,"state":"CONNECTED"}
```

| `status` | `state` | 意思 |
|---|---|---|
| -4 | `SETUP_REQUIRED` | 还没有账号密码 |
| -3 | `LOGIN_FAILED` | 登录失败，已停止重试 |
| -2 | `CLOSED` | OpenD 已退出 |
| -1 | `ORIGIN` | 尚未启动 |
| 0 | `INIT` | 登录中 |
| 1 | `REQUESTING_VERIFICATION_CODE` | 等待短信验证码 |
| 2 | `VERIFIYING_CODE` | 验证中 |
| 3 | `CONNECTED` | 已登录 |
| 4 | `REQUESTING_GRAPHIC_CODE` | 等待图形验证码 |

密码被拒绝后，响应会多一个 `chances_left`，表示剩余次数。

## 高级设置

一般使用不用设置。自动化部署，或想用环境变量登录时才需要。

<details>
<summary>环境变量</summary>

| 变量 | 默认 | 说明 |
|---|---|---|
| `FUTU_LOGIN_ACCOUNT` | 无 | 富途账号。不设置就用网页输入 |
| `FUTU_LOGIN_PWD_MD5` | 无 | 密码的 MD5，32 位小写十六进制 |
| `FUTU_LOG_LEVEL` | `no` | OpenD 的日志级别 |
| `FUTU_INIT_ON_START` | `yes` | 启动容器时自动登录 |
| `FUTU_SUPERVISE_PROCESS` | `yes` | OpenD 退出后自动重启 |

**网页保存的登录信息优先于环境变量。**

其他变量通常保持默认：`FUTU_PORT`（`11111`）、`SERVER_PORT`（`8000`）、`FUTU_IP`（`0.0.0.0`）、`FUTU_CREDENTIALS_FILE`（`/data/credentials.json`）。要换对外的端口，改 `docker run -p` 即可。`FUTU_LANG` 请保留 `en`，登录状态是靠英文消息判断的。

**生成 `FUTU_LOGIN_PWD_MD5`**

PowerShell：

```powershell
$p = Read-Host 'Password'; -join ([Security.Cryptography.MD5]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($p)) | ForEach-Object { $_.ToString('x2') }); Clear-Variable p
```

Linux：

```sh
read -rsp 'Password: ' p; echo; printf %s "$p" | md5sum | cut -d ' ' -f 1; unset p
```

不要用 `echo 密码 | md5sum`，它会多算一个换行，导致登录失败。

</details>

## 镜像版本

| 标签 | 来源 |
|---|---|
| `latest`、`10.14.7408` | `master` 分支 |
| `dev-latest`、`10.14.7408-dev` | `dev` 分支 |

`10.14.7408` 是 OpenD 的版本。镜像只有 `linux/amd64`。变更内容请看 [CHANGELOG](./CHANGELOG.md)。

## 开发

```sh
docker build -t futuopend .
```

要换 OpenD 版本，加上 `--build-arg FUTU_VERSION=10.14.7408_Ubuntu18.04`。

```sh
npm install
npm test
```

测试使用模拟的 OpenD，不会连到富途。请在 Linux 或 macOS 执行，有些测试无法在 Windows 上通过。

## 致谢

本项目源自 [kaelzhang/docker-image-futuopend](https://github.com/kaelzhang/docker-image-futuopend)。
