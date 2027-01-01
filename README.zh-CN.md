[繁體中文版](./README.md) | [English Version](./README.en.md)
 
# Docker Image 镜像: felaray/FutuOpenD

[![Build Status](https://github.com/kaelzhang/docker-image-futuopend/actions/workflows/docker.yml/badge.svg)](https://github.com/kaelzhang/docker-image-futuopend/actions/workflows/docker.yml)

真正可用的 FutuOpenD docker 镜像。

之所以创建这个项目的原因，是因为我试过很多 FutuOpenD 的 docker 镜像，要么是根本无法运行起来，要么没有处理短信验证码，或者是需要我们手动 `docker exec` 到容器里面处理验证码，导致根本不能够运维。

容器启动后会运行：
- 一个 FutuOpenD agent
- 一个 REST API 服务器，用于检查 FutuOpenD agent 的就绪状态，并支持你提交短信验证码，来进行必要的初始化

该镜像始终使用 `DOCKER_DEFAULT_PLATFORM=linux/amd64` 构建（[why?](https://stackoverflow.com/questions/71040681/qemu-x86-64-could-not-open-lib64-ld-linux-x86-64-so-2-no-such-file-or-direc)）并可在 Ubuntu 和 MacOS 上运行。

> **只想对外提供行情？** 这个镜像的 11111 端口包含完整的交易功能。请搭配 [docker-image-futuopend-gateway](https://github.com/felaray/docker-image-futuopend-gateway)，它只转发行情和订阅，并附上同时启动两者的 compose 文件。

## 安装

```sh
docker pull felaray/futuopend:latest
```

或者

```sh
docker pull felaray/futuopend:10.3.6308
```

## 最新支持的 FutuOpenD 镜像版本

- 10.3.6308_Ubuntu18.04
- 9.4.5418_Ubuntu16.04
- 9.4.5408_Ubuntu16.04
- 9.3.5308_Ubuntu16.04
- 9.2.5208_Ubuntu16.04

[其他版本](https://hub.docker.com/r/felaray/futuopend/tags)

## 用法

### 环境变量

- **FUTU_LOGIN_ACCOUNT** `string`（可省略，改用网页设置）
- **FUTU_LOGIN_PWD_MD5** `string`（可省略，改用网页设置）
- **FUTU_LANG** `string`，默认 `chs`
- **FUTU_LOG_LEVEL** `string`，默认 `no`
- **FUTU_IP** `string`, 默认 `"0.0.0.0"`, 不同于 FutuOpenD CMD 的默认 IP `127.0.0.1`，由于这个仓库的目的是用于 kubernetes 集群，需要让 FutuOpenD 能够接受其他容器的请求。
- **FUTU_PORT** `integer`，FutuOpenD 的端口，默认 `11111`
- **SERVER_PORT** `integer`，REST API 服务器的端口，默认 `8000`
- **FUTU_INIT_ON_START** `string="yes"`，容器启动时是否初始化 Futu OpenD agent，默认 `"yes"`
- **FUTU_SUPERVISE_PROCESS** `string="yes"` 是否需要监控 FutuOpenD 子进程，并且在退出的时候尝试重新连接。

### 生成 FUTU_LOGIN_PWD_MD5（Windows / Linux / macOS）

`FUTU_LOGIN_PWD_MD5` 需要 32 位小写十六进制 MD5 字符串（不包含空格和换行）。

1. 先设置明文密码变量

Windows PowerShell：

```powershell
$plain = "your_password_here"
```

Linux/macOS（bash/zsh）：

```sh
plain='your_password_here'
```

2. Windows PowerShell 5.1

```powershell
$bytes = [System.Text.Encoding]::UTF8.GetBytes($plain)
$md5 = [System.Security.Cryptography.MD5]::Create()
$hashBytes = $md5.ComputeHash($bytes)
$pwdMd5 = ($hashBytes | ForEach-Object { $_.ToString("x2") }) -join ""
$pwdMd5
```

3. PowerShell 7+

```powershell
$bytes = [System.Text.Encoding]::UTF8.GetBytes($plain)
$hashBytes = [System.Security.Cryptography.MD5]::HashData($bytes)
$pwdMd5 = ($hashBytes | ForEach-Object { $_.ToString("x2") }) -join ""
$pwdMd5
```

4. Linux（GNU coreutils）

```sh
pwd_md5=$(printf %s "$plain" | md5sum | awk '{print $1}')
echo "$pwd_md5"
```

5. macOS

```sh
pwd_md5=$(printf %s "$plain" | md5)
echo "$pwd_md5"
```

### Docker Run：如何启动容器

```sh
docker run \
--name FutuOpenD \
-e "SERVER_PORT=8081" \
-p 8081:8081 \
-p 11111:11111 \
-e "FUTU_LOGIN_ACCOUNT=$your_futu_id" \
-e "FUTU_LOGIN_PWD_MD5=$your_password_md5" \
felaray/futuopend:latest
```

### REST API 服务器

```sh
curl http://localhost:8081/status
```

返回示例：

```json
{
  "status": 1,
  "state": "REQUESTING_VERIFICATION_CODE"
}
```

初始化 FutuOpenD agent：

```sh
curl -X POST http://localhost:8081/init
```

提交短信验证码：

```sh
curl -X POST http://localhost:8081/verification-code \
  -H "Content-Type: application/json" \
  -d "{\"code\":\"123456\"}"
```

如果你偏好 Node.js：

```js
const baseUrl = 'http://localhost:8081'

const status = await fetch(`${baseUrl}/status`).then(r => r.json())
console.log(status)

await fetch(`${baseUrl}/init`, { method: 'POST' })
await fetch(`${baseUrl}/verification-code`, {
  method: 'POST',
  headers: {
    'content-type': 'application/json'
  },
  body: JSON.stringify({ code: '123456' })
})
```

#### 在网页上设置账号密码

```sh
docker run -d --name FutuOpenD --restart unless-stopped \
  -p 8000:8000 -p 11111:11111 \
  -v futu-login:/data \
  -v futu-opend:/root/.com.futunn.FutuOpenD \
  felaray/futuopend:latest
```

不设置 `FUTU_LOGIN_ACCOUNT` 和 `FUTU_LOGIN_PWD_MD5` 时，用浏览器打开 `http://localhost:8000/` 输入即可。登录成功后账号和密码的 MD5 会存到 `/data`，设置页随即锁定，之后启动会直接使用。只有登录失败时才能重新输入。

已保存的账号密码**优先于环境变量**。要换账号，请删除 `/data/credentials.json` 再重启容器。

#### 图形验证码

多次输错密码后，富途会要求图形验证码，此时状态是 `REQUESTING_GRAPHIC_CODE`。用浏览器打开 `http://localhost:8081/captcha`，看图输入即可。

也可以直接调用 API：`GET /captcha.png` 获取图片、`POST /captcha`（`{"code":"abc123"}`）提交、`POST /captcha/refresh` 换一张。

#### 登录失败

账号或密码不符时，状态会变成 `LOGIN_FAILED` 并停止重试，避免用完剩余次数（`chances_left`）。修正环境变量后重建容器即可。其他原因连续登录失败 3 次也会停止，可用 `POST /init` 再试。

> REST API 没有登录保护，请只在信任的网络使用，不要对外公开。

# @ostai/futuopend

## 安装

```sh
npm i @ostai/futuopend
```

## 用法

```js
const {
  // 连接到 REST API 服务器的 client manager
  FutuOpenDManager,
  // REST API 服务器状态枚举
  STATUS,
  // 启动带 mocked FutuOpenD 的测试服务器
  startMockServer
} = require('@ostai/futuopend')

const kill = startMockServer({
  port
})
```

# 贡献者指南

## 如何构建你自己的镜像

```sh
export VERSION=10.3.6308
export FUTU_VERSION=${VERSION}_Ubuntu18.04
```

```sh
TAG=felaray/futuopend


docker build -t $TAG:$VERSION \
  --build-arg FUTU_VERSION=$FUTU_VERSION \
  .
```

例如:

```sh
docker build -t felaray/futuopend:${VERSION} \
  --build-arg FUTU_VERSION=${FUTU_VERSION} \
  .
```
