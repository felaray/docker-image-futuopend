const test = require('ava')
const {EventEmitter} = require('node:events')
const {createHash} = require('node:crypto')
const {mkdtemp, readFile, writeFile} = require('node:fs/promises')
const {request} = require('node:http')
const {tmpdir} = require('node:os')
const {join} = require('node:path')
const {setTimeout} = require('node:timers/promises')

const {FutuManager} = require('../src/futu')
const md5 = require('../src/md5')

const NEED = 'Command tips: req_pic_verify_code\r\nNeed a graphic verification code\r\n'
const MISMATCH = 'Login failed,The account and password you\'ve entered don\'t match. 6 chances remained.\r\nLogin failed\r\n'

// Runs the manager against a fake FutuOpenD
const start = async (t, options) => {
  const children = []
  const manager = new FutuManager('opend', {
    login_account: 'a', login_pwd_md5: 'b', lang: 'en', log_level: 'no',
    ip: '127.0.0.1', api_port: 1, server_port: 0,
    retry_delay: 20, graphic_delay: 20,
    spawn: (cmd, args) => {
      const child = new EventEmitter()
      child.args = args
      child.sent = []
      child.write = x => child.sent.push(x)
      child.kill = () => {}
      children.push(child)
      return child
    },
    ...options
  })
  t.teardown(() => manager.close())
  await setTimeout(20)

  const call = (method, path, body, headers = {}) => new Promise((resolve, reject) => {
    const req = request({
      port: manager.port, host: '127.0.0.1', method, path, agent: false,
      headers: {'content-type': 'application/json', ...headers}
    }, res => {
      const chunks = []
      res.on('data', c => chunks.push(c))
      res.on('end', () => resolve({code: res.statusCode, body: Buffer.concat(chunks).toString()}))
    })
    req.on('error', reject)
    req.end(body === undefined ? undefined : JSON.stringify(body))
  })

  return {
    children,
    call,
    last: () => children[children.length - 1],
    state: async () => JSON.parse((await call('GET', '/status')).body)
  }
}

test('graphic code: asks for the image, takes the code, connects', async t => {
  const {last, call, state} = await start(t)
  last().emit('data', NEED)
  t.is((await state()).state, 'REQUESTING_GRAPHIC_CODE')
  t.is((await call('GET', '/captcha.png')).code, 404)
  await setTimeout(60)
  t.deepEqual(last().sent, ['req_pic_verify_code\r'])

  // The echo must not trigger another request
  last().emit('data', 'req_pic_verify_code\r\nRequesting a graphic verification code\r\n')
  await setTimeout(60)
  t.is(last().sent.length, 1)

  t.is((await call('POST', '/captcha', {code: 'aB12'})).code, 202)
  t.is(last().sent[1], 'input_pic_verify_code -code=aB12\r')
  t.is((await state()).state, 'VERIFIYING_CODE')

  // A wrong code can be followed by another image
  t.is((await call('POST', '/captcha/refresh')).code, 202)
  t.is(last().sent[2], 'req_pic_verify_code\r')

  last().emit('data', 'Login succ')
  last().emit('data', 'essful\r\n')
  t.is((await state()).state, 'CONNECTED')
  t.is((await call('POST', '/captcha', {code: 'aB12'})).code, 409)
})

test('graphic code: serves the image FutuOpenD saved', async t => {
  const {last, call} = await start(t, {graphic_delay: 1000})
  const file = join(await mkdtemp(join(tmpdir(), 'futu-')), 'PicVerifyCode.png')
  await writeFile(file, 'image-bytes')
  // On Windows drop the drive, so the path looks like the one in the container
  const path = file.replace(/^[A-Za-z]:/, '').replace(/\\/g, '/')
  last().emit('data', NEED + 'Graphic verification code has been downloaded to' + path.slice(0, 9))
  last().emit('data', path.slice(9) + '\r\nCommand tips: input_pic_verify_code -code=abc123\r\n')
  t.deepEqual(await call('GET', '/captcha.png'), {code: 200, body: 'image-bytes'})
  t.is((await call('GET', '/captcha')).code, 200)
  t.deepEqual(last().sent, [])
})

test('refused password: stops until told to start again', async t => {
  const {children, last, call, state} = await start(t)
  last().emit('data', MISMATCH)
  last().emit('close')
  await setTimeout(100)
  t.is(children.length, 1)
  t.deepEqual(await state(), {status: -3, state: 'LOGIN_FAILED', chances_left: 6})
  await call('POST', '/init')
  t.is(children.length, 2)
})

test('other exits restart; repeated login failures stop', async t => {
  const {children, last, state} = await start(t)
  last().emit('close')
  await setTimeout(60)
  t.is(children.length, 2)
  for (let i = 0; i < 3; i++) {
    last().emit('data', 'Login failed\r\n')
    last().emit('close')
    await setTimeout(250)
  }
  t.is(children.length, 4)
  t.is((await state()).state, 'LOGIN_FAILED')
})

test('only letters and digits reach FutuOpenD', async t => {
  const {last, call} = await start(t)
  last().emit('data', 'req_phone_verify_code\r\n')
  for (const code of ['1\rexit', '1\nexit', '1 2', '', '1;2', 123, 'a'.repeat(13)]) {
    t.is((await call('POST', '/verification-code', {code})).code, 400)
  }
  t.deepEqual(last().sent, [])
  t.is((await call('POST', '/verification-code', {code: '123456'})).code, 202)
  t.deepEqual(last().sent, ['input_phone_verify_code -code=123456\r'])
})

test('pages of other sites cannot post', async t => {
  const {call} = await start(t)
  t.is((await call('POST', '/init', undefined, {origin: 'http://evil.example'})).code, 403)
  t.is((await call('POST', '/init', undefined, {origin: 'http://nas:8000', host: 'nas:8000'})).code, 202)
})

test('md5 matches the real one', t => {
  for (const s of ['', 'abc', '密碼🙂', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'P@ss w0rd'.repeat(30)]) {
    t.is(md5(s), createHash('md5').update(s).digest('hex'))
  }
})

test('setup: saved only once it works, then locked and reused', async t => {
  const credentials_file = join(await mkdtemp(join(tmpdir(), 'futu-')), 'credentials.json')
  const options = {login_account: '', login_pwd_md5: '', credentials_file}
  const {children, last, call, state} = await start(t, options)
  const wrong = {account: '10001', password_md5: md5('wrong')}
  const right = {account: '10001', password_md5: md5('right')}

  t.is(children.length, 0)
  t.is((await state()).state, 'SETUP_REQUIRED')
  t.is((await call('POST', '/init')).code, 409)
  for (const bad of [{}, {account: 'a b', password_md5: right.password_md5}, {account: 'a', password_md5: 'plain'}]) {
    t.is((await call('POST', '/setup', bad)).code, 400)
  }
  t.is((await call('POST', '/setup', right, {origin: 'http://evil.example'})).code, 403)

  t.is((await call('POST', '/setup', wrong)).code, 202)
  t.is((await call('POST', '/setup', right)).code, 409)
  last().emit('data', MISMATCH)
  last().emit('close')
  await t.throwsAsync(readFile(credentials_file))

  t.is((await call('POST', '/setup', right)).code, 202)
  t.true(last().args.includes('-login_pwd_md5=' + right.password_md5))
  last().emit('data', 'Login successful\r\n')
  t.deepEqual(JSON.parse(await readFile(credentials_file, 'utf8')), right)
  t.is((await call('POST', '/setup', wrong)).code, 409)
  t.false((await call('GET', '/status')).body.includes('10001'))

  // A new container with the same volume, and an outdated variable
  const next = await start(t, {...options, login_account: 'old', login_pwd_md5: md5('old')})
  t.is(next.children.length, 1)
  t.true(next.last().args.includes('-login_account=10001'))
})

test('a browser gets the page at /, others the status', async t => {
  const {call} = await start(t)
  t.true((await call('GET', '/', undefined, {accept: 'text/html,*/*'})).body.includes('<form'))
  t.is(JSON.parse((await call('GET', '/')).body).state, 'INIT')
})

test('a wrong phone code can be entered again', async t => {
  const {last, call} = await start(t)
  last().emit('data', 'req_phone_verify_code\r\n')
  await call('POST', '/verification-code', {code: '111'})
  await call('POST', '/verification-code', {code: '222'})
  t.is(last().sent[1], 'input_phone_verify_code -code=222\r')
})
