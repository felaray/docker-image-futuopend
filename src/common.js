const {inspect} = require('node:util')

const STATUS = {
  // No account and password yet
  SETUP_REQUIRED: -4,
  // The account or password was refused; FutuOpenD is not restarted
  LOGIN_FAILED: -3,
  CLOSED: -2,
  ORIGIN: -1,
  INIT: 0,
  REQUESTING_VERIFICATION_CODE: 1,
  VERIFIYING_CODE: 2,
  CONNECTED: 3,
  REQUESTING_GRAPHIC_CODE: 4
}

const STATUS_TEXT = {
  [STATUS.SETUP_REQUIRED]: 'SETUP_REQUIRED',
  [STATUS.LOGIN_FAILED]: 'LOGIN_FAILED',
  [STATUS.CLOSED]: 'CLOSED',
  [STATUS.ORIGIN]: 'ORIGIN',
  [STATUS.INIT]: 'INIT',
  [STATUS.REQUESTING_VERIFICATION_CODE]: 'REQUESTING_VERIFICATION_CODE',
  [STATUS.VERIFIYING_CODE]: 'VERIFIYING_CODE',
  [STATUS.CONNECTED]: 'CONNECTED',
  [STATUS.REQUESTING_GRAPHIC_CODE]: 'REQUESTING_GRAPHIC_CODE'
}

const KEY_GETTER = Symbol('getter')

const statusText = status => STATUS_TEXT[status] || 'UNKNOWN'


class OutputManager {
  #output = ''
  #closed = false
  #max = 200

  add (chunk) {
    if (this.#closed) {
      return
    }

    this.#output += chunk

    const {length} = this.#output

    if (length > this.#max) {
      this.#output = this.#output.slice(length - this.#max)
    }
  }

  [inspect.custom] () {
    return this.#output
  }

  includes (str) {
    const index = this.#output.indexOf(str)

    if (!~ index) {
      return false
    }

    this.#output = this.#output.slice(index + str.length)
    return true
  }

  close () {
    this.#output = ''
    this.#closed = true
  }
}


module.exports = {
  STATUS,
  STATUS_TEXT,
  statusText,
  KEY_GETTER,
  OutputManager
}
