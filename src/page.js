const md5 = require('./md5')

module.exports = `<!doctype html>
<html lang="zh-Hant">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>FutuOpenD</title>
<style>
body{font:16px system-ui;max-width:24rem;margin:3rem auto;padding:0 1rem}
img{display:block;min-height:3rem;margin:1rem 0;border:1px solid #ccc}
input,button{font:inherit;padding:.4rem}
label{display:block;margin:.8rem 0}
label input{display:block;width:100%;box-sizing:border-box;margin-top:.2rem}
#error{color:#b00020}
</style>
<h1>FutuOpenD</h1>
<p id="state" role="status">讀取中…</p>
<form id="setup" hidden>
  <label>富途帳號<input id="account" autocomplete="off" maxlength="64" required></label>
  <label>登入密碼<input id="password" type="password" autocomplete="off" required></label>
  <button>登入</button>
  <p>登入成功後才會儲存，之後重新啟動不用再填。</p>
</form>
<form id="verify" hidden>
  <img id="image" alt="圖形驗證碼">
  <input id="code" aria-label="驗證碼" autocomplete="off" maxlength="12" pattern="[A-Za-z0-9]+" required>
  <button>送出</button>
  <button type="button" id="refresh">換一張</button>
</form>
<p id="error" role="alert"></p>
<script>
const md5 = ${md5}
const $ = id => document.getElementById(id)
const TEXT = {
  SETUP_REQUIRED: '請輸入富途帳號和密碼',
  LOGIN_FAILED: '登入失敗，已停止重試。請確認後重新輸入帳號和密碼',
  CLOSED: 'OpenD 已關閉，稍後會重新啟動',
  ORIGIN: '尚未啟動',
  INIT: '登入中…',
  REQUESTING_VERIFICATION_CODE: '請輸入簡訊驗證碼',
  VERIFIYING_CODE: '驗證中…若一直沒有結果，可以重新輸入',
  CONNECTED: '已登入，可以關閉這個頁面',
  REQUESTING_GRAPHIC_CODE: '請輸入圖片中的驗證碼'
}
const loadImage = () => { $('image').src = '/captcha.png?' + Date.now() }
const post = async (path, body) => {
  $('error').textContent = ''
  try {
    const res = await fetch(path, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: body && JSON.stringify(body)
    })
    if (res.ok) return true
    $('error').textContent = (await res.json()).error
  } catch (err) {
    $('error').textContent = '連不到容器'
  }
  return false
}
let last
let graphic = false
const poll = async () => {
  try {
    const s = await (await fetch('/status')).json()
    $('state').textContent = (TEXT[s.state] || s.state)
      + (s.chances_left === undefined ? '' : '（剩 ' + s.chances_left + ' 次機會）')
    if (s.state !== last) {
      if (s.state === 'REQUESTING_GRAPHIC_CODE') {
        graphic = true
        loadImage()
      } else if (s.state === 'REQUESTING_VERIFICATION_CODE') {
        graphic = false
      }
      last = s.state
    }
    $('setup').hidden = !['SETUP_REQUIRED', 'LOGIN_FAILED'].includes(s.state)
    $('verify').hidden = ![
      'REQUESTING_GRAPHIC_CODE', 'REQUESTING_VERIFICATION_CODE', 'VERIFIYING_CODE'
    ].includes(s.state)
    $('image').hidden = $('refresh').hidden = !graphic
  } catch (err) {
    $('state').textContent = '連不到容器'
  }
}
const loop = async () => {
  await poll()
  setTimeout(loop, 2000)
}
// The image may not be there yet
$('image').onerror = () => { if (graphic) setTimeout(loadImage, 1500) }
$('setup').onsubmit = async e => {
  e.preventDefault()
  const ok = await post('/setup', {
    account: $('account').value.trim(),
    password_md5: md5($('password').value)
  })
  if (ok) $('password').value = ''
  poll()
}
$('verify').onsubmit = async e => {
  e.preventDefault()
  const ok = await post(graphic ? '/captcha' : '/verification-code', {code: $('code').value.trim()})
  if (ok) $('code').value = ''
  poll()
}
$('refresh').onclick = async () => {
  if (await post('/captcha/refresh')) setTimeout(loadImage, 1500)
}
loop()
</script>
</html>
`
