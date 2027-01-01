const {createServer} = require('node:http')
const {readFile} = require('node:fs/promises')

const {
  STATUS,
  statusText
} = require('./common')
const {
  parseCredentials,
  loadCredentials,
  saveCredentials
} = require('./credentials')
const page = require('./page')


// The code is typed into FutuOpenD's console, so anything else,
//   a line break above all, could smuggle in another command
const REGEX_CODE = /^[A-Za-z0-9]{1,12}$/
const REGEX_ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g

const MAX_BODY = 10 * 1024
const MAX_TAIL = 4096
const MAX_RETRY_DELAY = 5 * 60 * 1000

// Other login failures may be temporary, but each try could count
//   against the account, so give up after a few
const MAX_LOGIN_FAILURES = 3

// What FutuOpenD prints -> what happened
const OUTPUT_RULES = [
  ['phone', /req_phone_verify_code/],
  ['graphic', /Need a graphic verification code|req_pic_verify_code/],
  ['image', /downloaded to\s*(\/[^\r\n]*?PicVerifyCode\.png)/],
  ['refused', /password you've entered don't match[^\r\n]*[\r\n]/],
  ['failed', /Login failed/],
  ['connected', /Login successful/]
]

const readJsonBody = req => new Promise((resolve, reject) => {
  let raw = ''

  req.setEncoding('utf8')

  req.on('data', chunk => {
    raw += chunk

    if (raw.length > MAX_BODY) {
      reject(new Error('Request body too large'))
      req.destroy()
    }
  })

  req.on('end', () => {
    if (!raw) {
      resolve(null)
      return
    }

    try {
      resolve(JSON.parse(raw))
    } catch (err) {
      reject(new Error(`Invalid JSON body: ${err.message}`))
    }
  })

  req.on('error', reject)
})

const sendJson = (res, statusCode, payload) => {
  const body = JSON.stringify(payload)

  res.statusCode = statusCode
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('content-length', Buffer.byteLength(body))
  res.end(body)
}

const sendBody = (res, type, body) => {
  res.setHeader('content-type', type)
  res.setHeader('cache-control', 'no-store')
  res.end(body)
}

// Browsers send `Origin` on a POST, so a page of another site is refused here
const isCrossSite = ({headers: {origin, host}}) => {
  if (!origin) {
    return false
  }

  try {
    return new URL(origin).host !== host
  } catch (err) {
    return true
  }
}


class FutuManager {
  #cmd
  #credentials
  #credentials_file
  #unsaved = false
  #lang
  #log_level
  #ip
  #api_port
  #status
  #supervise
  #retry
  #should_log
  #server
  #child
  #code
  #tail = ''
  #spawn
  #retry_delay
  #retry_timer
  #graphic_timer
  #graphic_delay
  #graphic_image
  #submitted
  #refused = false
  #login_failed = false
  #failures = 0
  #restarts = 0
  #chances
  #closing = false

  constructor (cmd, {
    login_account,
    login_pwd_md5,
    // Where a login entered on the web page is kept
    credentials_file,
    lang,
    log_level,
    ip,
    api_port,
    server_port,

    // Whether to auto-init the FutuOpenD process
    auto_init = true,

    // Whether to supervise the FutuOpenD process, and restart it if it closes
    supervise = true,

    // Delay before the first restart, doubled each time
    retry_delay = 5000,
    // How long to wait for FutuOpenD to fetch the image by itself
    graphic_delay = 3000,
    spawn = (...args) => require('node-pty').spawn(...args)
  }) {
    this.#spawn = spawn
    this.#retry_delay = retry_delay
    this.#graphic_delay = graphic_delay
    this.#cmd = cmd
    this.#ip = ip
    this.#credentials_file = credentials_file
    // The saved one has worked before, so it goes first
    this.#credentials = credentials_file && loadCredentials(credentials_file)
      || (login_account && login_pwd_md5
        ? {account: login_account, password_md5: login_pwd_md5}
        : null)
    this.#lang = lang
    this.#log_level = log_level
    this.#api_port = api_port
    this.#status = this.#credentials
      ? STATUS.ORIGIN
      : STATUS.SETUP_REQUIRED
    this.#supervise = supervise
    this.#retry = parseInt(
      // For testing purposes
      process.env.FUTU_RETRY,
      10
    ) || 0

    this.#should_log = log_level !== 'no'

    this.#server = createServer((req, res) => {
      this.#handleRequest(req, res).catch(err => {
        this.#error('HTTP server error:', err)
        if (!res.writableEnded) {
          sendJson(res, 500, {
            error: 'Internal server error'
          })
        }
      })
    })

    this.#server.listen(server_port, () => {
      this.#log(`REST API server is listening on port ${server_port}`)
    })

    if (auto_init) {
      this.#init()
    }
  }

  #log(...msg) {
    if (this.#should_log) {
      console.log('[INFO]', ...msg)
    }
  }

  #error(...msg) {
    if (this.#should_log) {
      console.error('[ERROR]', ...msg)
    }
  }

  get port () {
    return this.#server.address().port
  }

  close () {
    this.#closing = true
    this.#clear_timers()
    this.#server.close()
    if (this.#child) {
      this.#child.kill()
    }
  }

  #clear_timers () {
    clearTimeout(this.#retry_timer)
    clearTimeout(this.#graphic_timer)
  }

  async #handleRequest(req, res) {
    const url = new URL(req.url, 'http://127.0.0.1')

    if (req.method === 'GET' && url.pathname === '/') {
      // The page for browsers, the status for everything else
      if ((req.headers.accept || '').includes('text/html')) {
        sendBody(res, 'text/html; charset=utf-8', page)
      } else {
        sendJson(res, 200, this.#statusResponse())
      }
      return
    }

    if (req.method === 'GET' && url.pathname === '/status') {
      sendJson(res, 200, this.#statusResponse())
      return
    }

    if (req.method === 'GET' && url.pathname === '/captcha') {
      sendBody(res, 'text/html; charset=utf-8', page)
      return
    }

    if (req.method === 'GET' && url.pathname === '/captcha.png') {
      let image

      try {
        image = this.#graphic_image && await readFile(this.#graphic_image)
      } catch (err) {
        this.#error('failed to read the image:', err)
      }

      if (image) {
        sendBody(res, 'image/png', image)
      } else {
        sendJson(res, 404, {
          error: 'No graphic verification code for now'
        })
      }
      return
    }

    if (req.method === 'POST' && isCrossSite(req)) {
      sendJson(res, 403, {
        error: 'Cross-site request refused'
      })
      return
    }

    if (req.method === 'POST' && url.pathname === '/captcha/refresh') {
      if (!this.#accepts_graphic_code()) {
        sendJson(res, 409, {
          error: 'FutuOpenD is not asking for a graphic verification code'
        })
        return
      }

      this.#request_graphic_code()
      sendJson(res, 202, {
        ok: true,
        ...this.#statusResponse()
      })
      return
    }

    if (req.method === 'POST' && url.pathname === '/setup') {
      let credentials

      try {
        credentials = parseCredentials(await readJsonBody(req))
      } catch (err) {
        sendJson(res, 400, {
          error: err.message
        })
        return
      }

      if (!credentials) {
        sendJson(res, 400, {
          error: 'The account or the password is not in a valid format'
        })
        return
      }

      // A login that works, or is under way, cannot be replaced
      if (![STATUS.SETUP_REQUIRED, STATUS.LOGIN_FAILED].includes(this.#status)) {
        sendJson(res, 409, {
          error: 'Already set up'
        })
        return
      }

      this.#credentials = credentials
      this.#unsaved = true
      this.#init()
      sendJson(res, 202, {
        ok: true,
        ...this.#statusResponse()
      })
      return
    }

    if (req.method === 'POST' && url.pathname === '/init') {
      if (!this.#credentials) {
        sendJson(res, 409, {
          error: 'Set the account and the password first'
        })
        return
      }

      this.#init()
      sendJson(res, 202, {
        ok: true,
        ...this.#statusResponse()
      })
      return
    }

    if (
      req.method === 'POST'
      && ['/verification-code', '/verify-code', '/captcha'].includes(url.pathname)
    ) {
      let payload

      try {
        payload = await readJsonBody(req)
      } catch (err) {
        sendJson(res, 400, {
          error: err.message
        })
        return
      }

      const code = payload && payload.code

      if (typeof code !== 'string' || !REGEX_CODE.test(code.trim())) {
        sendJson(res, 400, {
          error: 'The code must be 1 to 12 letters or digits'
        })
        return
      }

      const graphic = url.pathname === '/captcha'

      if (graphic !== this.#accepts_graphic_code()) {
        sendJson(res, 409, {
          error: graphic
            ? 'FutuOpenD is not asking for a graphic verification code'
            : 'FutuOpenD is asking for a graphic verification code, use /captcha'
        })
        return
      }

      if (graphic) {
        this.#submit('pic', code.trim())
      } else {
        this.verify_code(code.trim())
      }

      sendJson(res, 202, {
        ok: true,
        ...this.#statusResponse()
      })
      return
    }

    sendJson(res, 404, {
      error: 'Not found'
    })
  }

  #statusResponse() {
    return {
      status: this.#status,
      state: statusText(this.#status),
      // Login tries left, as FutuOpenD last reported
      ...(this.#chances === undefined ? {} : {chances_left: this.#chances})
    }
  }

  #init() {
    if (this.#status >= STATUS.INIT || !this.#credentials) {
      // Already inited, or nothing to log in with
      return
    }

    this.#clear_timers()
    this.#status = STATUS.INIT
    this.#tail = ''
    this.#graphic_image = undefined
    this.#submitted = undefined
    this.#refused = false
    this.#login_failed = false

    this.#log('Initializing FutuOpenD with options ...', {
      ip: this.#ip,
      login_account: this.#credentials.account,
      login_pwd_md5: '<hidden>',
      lang: this.#lang,
      log_level: this.#log_level,
      api_port: this.#api_port
    })

    this.#child = this.#spawn(this.#cmd, [
      `-login_account=${this.#credentials.account}`,
      `-login_pwd_md5=${this.#credentials.password_md5}`,
      `-lang=${this.#lang}`,
      `-log_level=${this.#log_level}`,
      // Ref:
      // https://openapi.futunn.com/futu-api-doc/en/opend/opend-cmd.html#7191
      `-api_ip=${this.#ip}`,
      `-websocket_ip=${this.#ip}`,
      `-api_port=${this.#api_port}`
    ], {
      name: 'xterm-color',
      cols: 80,
      rows: 30,
      cwd: process.cwd(),
      env: {
        ...process.env,
        FUTU_RETRY: this.#retry
      }
    })

    this.#child.on('data', chunk => {
      process.stdout.write(chunk)
      this.#read(chunk)
    })

    this.#child.on('error', err => {
      this.#error('FutuOpenD error:', err)
    })

    this.#child.on('exit', () => {
      this.#error('FutuOpenD exited')
    })

    this.#child.on('close', () => {
      this.#log('FutuOpenD closed')

      this.#closed()
    })
  }

  #closed () {
    this.#clear_timers()
    this.#graphic_image = undefined

    if (this.#login_failed) {
      this.#failures++
    }

    if (this.#refused || this.#failures >= MAX_LOGIN_FAILURES) {
      // Restarting would only use up the tries left.
      // `POST /init`, or a restart of the container, tries again
      this.#status = STATUS.LOGIN_FAILED
      this.#failures = 0
      console.error('[ERROR] Login failed, will not retry. Check the account and the password')
      return
    }

    this.#status = STATUS.CLOSED

    if (this.#supervise && !this.#closing) {
      const delay = Math.min(
        this.#retry_delay * 2 ** this.#restarts++,
        MAX_RETRY_DELAY
      )

      this.#retry++
      this.#retry_timer = setTimeout(() => this.#init(), delay)
    }
  }

  // Output comes in arbitrary chunks, so match on what has piled up
  //   and drop what has been handled
  #read (chunk) {
    if (this.#status === STATUS.CONNECTED) {
      return
    }

    this.#tail = (this.#tail + chunk).replace(REGEX_ANSI, '').slice(- MAX_TAIL)

    for (;;) {
      let first

      for (const [event, regex] of OUTPUT_RULES) {
        const match = regex.exec(this.#tail)

        if (match && (!first || match.index < first.match.index)) {
          first = {event, match}
        }
      }

      if (!first) {
        return
      }

      const {event, match} = first
      this.#tail = this.#tail.slice(match.index + match[0].length)
      this.#handle(event, match)
    }
  }

  #handle (event, match) {
    if (event === 'phone') {
      this.#status = STATUS.REQUESTING_VERIFICATION_CODE

      if (this.#code) {
        this.#submit('phone', this.#code)
      }
      return
    }

    if (event === 'graphic') {
      // The same text is printed several times for one request
      if (this.#status === STATUS.REQUESTING_GRAPHIC_CODE) {
        return
      }

      this.#status = STATUS.REQUESTING_GRAPHIC_CODE
      this.#graphic_image = undefined
      this.#graphic_timer = setTimeout(
        () => this.#request_graphic_code(),
        this.#graphic_delay
      )
      return
    }

    if (event === 'image') {
      clearTimeout(this.#graphic_timer)
      this.#graphic_image = match[1]
      this.#status = STATUS.REQUESTING_GRAPHIC_CODE
      return
    }

    if (event === 'refused') {
      const chances = /(\d+) chances?/.exec(match[0])
      this.#chances = chances ? Number(chances[1]) : undefined
      this.#refused = true
      return
    }

    if (event === 'failed') {
      this.#login_failed = true
      return
    }

    this.#status = STATUS.CONNECTED
    this.#clear_timers()
    this.#graphic_image = undefined
    this.#chances = undefined
    this.#failures = 0
    this.#restarts = 0
    this.#save()
  }

  #save () {
    if (!this.#unsaved || !this.#credentials_file) {
      return
    }

    try {
      saveCredentials(this.#credentials_file, this.#credentials)
      this.#unsaved = false
    } catch (err) {
      // Logged in all the same, it only has to be entered again next time
      console.error('[ERROR] Failed to save the login:', err.message)
    }
  }

  // Also true after a code was sent, in case it was wrong
  #accepts_graphic_code () {
    return this.#status === STATUS.REQUESTING_GRAPHIC_CODE
      || (this.#status === STATUS.VERIFIYING_CODE && this.#submitted === 'pic')
  }

  #request_graphic_code () {
    clearTimeout(this.#graphic_timer)
    this.#status = STATUS.REQUESTING_GRAPHIC_CODE
    this.#graphic_image = undefined
    this.#child.write('req_pic_verify_code\r')
  }

  // A phone code may come before FutuOpenD asks for it
  verify_code (code) {
    if (
      this.#status === STATUS.REQUESTING_VERIFICATION_CODE
      // The last one may have been wrong
      || (this.#status === STATUS.VERIFIYING_CODE && this.#submitted === 'phone')
    ) {
      this.#submit('phone', code)
    } else if (this.#status !== STATUS.CONNECTED) {
      this.#code = code
    }
  }

  #submit (kind, code) {
    this.#code = undefined
    this.#submitted = kind
    this.#status = STATUS.VERIFIYING_CODE
    this.#child.write(`input_${kind}_verify_code -code=${code}\r`)
  }
}


module.exports = {
  STATUS,
  FutuManager
}
