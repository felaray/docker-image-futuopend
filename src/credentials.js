const {readFileSync, writeFileSync, renameSync} = require('node:fs')

// Phone numbers, emails and Futu IDs
const REGEX_ACCOUNT = /^[A-Za-z0-9@._+-]{1,64}$/
const REGEX_MD5 = /^[0-9a-f]{32}$/

const parseCredentials = input => {
  const {account, password_md5} = input || {}

  return typeof account === 'string'
    && REGEX_ACCOUNT.test(account)
    && typeof password_md5 === 'string'
    && REGEX_MD5.test(password_md5)
    ? {account, password_md5}
    : null
}

const loadCredentials = file => {
  let raw

  try {
    raw = readFileSync(file, 'utf8')
  } catch (err) {
    if (err.code !== 'ENOENT') {
      console.error('[ERROR] Failed to read the saved login:', err.message)
    }
    return null
  }

  try {
    return parseCredentials(JSON.parse(raw))
  } catch (err) {
    console.error('[ERROR] The saved login is damaged, ignored')
    return null
  }
}

// Write aside and rename, so a crash cannot leave half a file
const saveCredentials = (file, credentials) => {
  writeFileSync(`${file}.tmp`, JSON.stringify(credentials), {mode: 0o600})
  renameSync(`${file}.tmp`, file)
}

module.exports = {
  parseCredentials,
  loadCredentials,
  saveCredentials
}
