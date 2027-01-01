# docker-image-futuopend

[繁體中文](./README.md) | [简体中文](./README.zh-CN.md) | English

[![Build](https://github.com/felaray/docker-image-futuopend/actions/workflows/docker.yml/badge.svg?branch=master)](https://github.com/felaray/docker-image-futuopend/actions/workflows/docker.yml)

Run Futu OpenD in Docker and log in from a browser, with no commands inside the container.

- **Web login**: enter the account and password once. They are saved after the login works.
- **Verification codes**: enter graphic and SMS codes on the same page.
- **Account protection**: a wrong password stops the retries, so the remaining attempts are not used up.

> [!WARNING]
> **Breaking change (2027-01-01): port 8000 is now a web page and REST API instead of a WebSocket. The two are not compatible.**
> Both `latest` and `10.3.6308` now hold the new version. If your program connects to port 8000, change it before you update the image.

| | Before | Now |
|---|---|---|
| Check the state | Send `STATUS` over the WebSocket | `GET /status` |
| Learn that a code is needed, or that login worked | The server pushes `REQUEST_CODE` or `CONNECTED` | Poll `GET /status` |
| Submit an SMS code | Send `VERIFY_CODE` over the WebSocket | `POST /verification-code`, or use the web page |
| Start the login | Send `INIT` over the WebSocket | `POST /init` |
| Wrong password | Retries at once | Stops until you enter it again |
| OpenD exits unexpectedly | Restarts at once | Waits 5 seconds, then longer each time |

**Not affected**: the OpenD API on port 11111 and the existing environment variables. If you only use the Futu SDK on 11111, your code needs no change.

If you need the old version, build it from [the source before this change](https://github.com/felaray/docker-image-futuopend/tree/df17ce4).

## Quick start

```sh
docker run -d --name FutuOpenD --restart unless-stopped \
  -p 8000:8000 \
  -p 127.0.0.1:11111:11111 \
  -v futu-login:/data \
  -v futu-opend:/root/.com.futunn.FutuOpenD \
  felaray/futuopend:latest
```

1. Open `http://HOST:8000/` and enter the Futu account and password. The page is in Traditional Chinese.
2. If Futu asks for a verification code, enter it on the same page.
3. Once the page shows 已登入 (logged in), connect with the Futu SDK:

```python
from futu import OpenQuoteContext

ctx = OpenQuoteContext(host="127.0.0.1", port=11111)
print(ctx.get_market_snapshot(["HK.00700"]))
ctx.close()
```

The two volumes keep the login and OpenD's own data, so an updated container does not ask for the password again. Futu may still ask for a verification code.

## Security

| Port | What it serves | Protection |
|---|---|---|
| 11111 | The OpenD API, **including account and trading functions** | None |
| 8000 | Login page and status API | None |

- Do not expose either port to the internet. The example above opens 11111 to the local machine only.
- The browser turns the password into an MD5 before sending it, and only the MD5 is saved. It is still enough to log in to OpenD, so protect it like the password.
- **Other devices or cloud programs only need quotes?** Add [docker-image-futuopend-gateway](https://github.com/felaray/docker-image-futuopend-gateway). It forwards quotes and subscriptions only, and has a compose file that starts both.

## Common situations

**Login failed (`LOGIN_FAILED`)**
Check the account and password in the Futu app or website first, then enter them again on the login page. The page shows the attempts left.

**The Futu password was changed**
The next login fails and stops. Enter the new password on the login page.

**Switching accounts**
The setup form is locked after a login works, so delete the saved login first:

```sh
docker exec FutuOpenD rm /data/credentials.json
docker restart FutuOpenD
```

If the login environment variables are set, the restarted container uses those.

**OpenD exits unexpectedly**
It restarts after 5 seconds, doubled each time up to 5 minutes. Three login failures in a row stop it; `POST /init` tries again.

## REST API

Only needed for automation. The login page is enough otherwise.

| Request | Description |
|---|---|
| `GET /status` | Current state |
| `POST /setup` | Set the login: `{"account":"...","password_md5":"..."}`. Only in `SETUP_REQUIRED` or `LOGIN_FAILED` |
| `POST /verification-code` | Submit an SMS code: `{"code":"123456"}` |
| `GET /captcha.png` | Image of the graphic code |
| `POST /captcha` | Submit a graphic code: `{"code":"abc123"}` |
| `POST /captcha/refresh` | Get another image |
| `POST /init` | Log in again with the current account and password |

```sh
$ curl http://localhost:8000/status
{"status":3,"state":"CONNECTED"}
```

| `status` | `state` | Meaning |
|---|---|---|
| -4 | `SETUP_REQUIRED` | No account and password yet |
| -3 | `LOGIN_FAILED` | Login failed, retries stopped |
| -2 | `CLOSED` | OpenD has exited |
| -1 | `ORIGIN` | Not started |
| 0 | `INIT` | Logging in |
| 1 | `REQUESTING_VERIFICATION_CODE` | Waiting for an SMS code |
| 2 | `VERIFIYING_CODE` | Checking the code |
| 3 | `CONNECTED` | Logged in |
| 4 | `REQUESTING_GRAPHIC_CODE` | Waiting for a graphic code |

After a refused password the response also has `chances_left`, the attempts left.

## Advanced settings

Not needed for normal use. They are for automated deployments, or for logging in with environment variables.

<details>
<summary>Environment variables</summary>

| Variable | Default | Description |
|---|---|---|
| `FUTU_LOGIN_ACCOUNT` | none | Futu account. Leave it out to use the web page |
| `FUTU_LOGIN_PWD_MD5` | none | MD5 of the password, 32 lowercase hexadecimal digits |
| `FUTU_LOG_LEVEL` | `no` | OpenD log level |
| `FUTU_INIT_ON_START` | `yes` | Log in when the container starts |
| `FUTU_SUPERVISE_PROCESS` | `yes` | Restart OpenD when it exits |

**A login saved from the web page takes priority over the environment variables.**

The others can normally keep their defaults: `FUTU_PORT` (`11111`), `SERVER_PORT` (`8000`), `FUTU_IP` (`0.0.0.0`), and `FUTU_CREDENTIALS_FILE` (`/data/credentials.json`). To use another port on the host, change `docker run -p`. Keep `FUTU_LANG` at `en`: the login state is read from the English messages.

**Create `FUTU_LOGIN_PWD_MD5`**

PowerShell:

```powershell
$p = Read-Host 'Password'; -join ([Security.Cryptography.MD5]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($p)) | ForEach-Object { $_.ToString('x2') }); Clear-Variable p
```

Linux:

```sh
read -rsp 'Password: ' p; echo; printf %s "$p" | md5sum | cut -d ' ' -f 1; unset p
```

Do not use `echo password | md5sum`. It includes a line break, and the login fails.

</details>

## Image tags

| Tag | Source |
|---|---|
| `latest`, `10.14.7408` | `master` branch |
| `dev-latest`, `10.14.7408-dev` | `dev` branch |

`10.14.7408` is the OpenD version. The image is `linux/amd64` only. See the [CHANGELOG](./CHANGELOG.md) for changes.

## Development

```sh
docker build -t futuopend .
```

For another OpenD version, add `--build-arg FUTU_VERSION=10.14.7408_Ubuntu18.04`.

```sh
npm install
npm test
```

The tests use a stand-in for OpenD and never contact Futu. Run them on Linux or macOS; some cannot pass on Windows.

## Credits

Based on [kaelzhang/docker-image-futuopend](https://github.com/kaelzhang/docker-image-futuopend).
