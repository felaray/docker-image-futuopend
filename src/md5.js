// Also sent to the browser as source text (see page.js), so keep it self-contained.
// Browsers offer no MD5, and no `crypto.subtle` at all on a plain http page
module.exports = function md5 (text) {
  const bytes = Array.from(new TextEncoder().encode(text))
  const bits = bytes.length * 8

  bytes.push(0x80)
  while (bytes.length % 64 !== 56) bytes.push(0)
  for (let i = 0; i < 8; i++) bytes.push(Math.floor(bits / 2 ** (8 * i)) & 255)

  const shifts = [[7, 12, 17, 22], [5, 9, 14, 20], [4, 11, 16, 23], [6, 10, 15, 21]]
  const state = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476]

  for (let at = 0; at < bytes.length; at += 64) {
    let [a, b, c, d] = state

    for (let i = 0; i < 64; i++) {
      const round = i >> 4
      const f = [b & c | ~b & d, d & b | ~d & c, b ^ c ^ d, c ^ (b | ~d)][round]
      const g = at + 4 * ([i, 5 * i + 1, 3 * i + 5, 7 * i][round] % 16)
      const word = bytes[g] | bytes[g + 1] << 8 | bytes[g + 2] << 16 | bytes[g + 3] << 24
      const sum = a + f + word + Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) | 0
      const shift = shifts[round][i % 4]

      a = d
      d = c
      c = b
      b = b + (sum << shift | sum >>> 32 - shift) | 0
    }

    [a, b, c, d].forEach((x, i) => { state[i] = state[i] + x | 0 })
  }

  return state.map(x =>
    [0, 8, 16, 24].map(s => (x >>> s & 255).toString(16).padStart(2, '0')).join('')
  ).join('')
}
