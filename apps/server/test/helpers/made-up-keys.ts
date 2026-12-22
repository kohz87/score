import fc from 'fast-check'

// Keys for tests, put together at run time: no text shaped like a key sits in the repository.
const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const LOWER = 'abcdefghijklmnopqrstuvwxyz'
const DIGITS = '0123456789'
const chars = (from: string, length: number) =>
  fc
    .array(fc.constantFrom(...from), { minLength: length, maxLength: length })
    .map((picked) => picked.join(''))
/** Random text always holds each class; a body without one is not a key the shapes promise to know. */
const mixed = (from: string, length: number) =>
  chars(from, length - 4).map((body) => `q7R${body.slice(0, 9)}m${body.slice(9)}`)

const alnum = UPPER + LOWER + DIGITS
const base64url = `${alnum}-_`

/** Name, and a key of the real length. */
export const KEY_SHAPES: readonly [string, fc.Arbitrary<string>][] = [
  ['OpenAI', mixed(alnum, 48).map((body) => 'sk-' + body)],
  ['Anthropic', mixed(alnum, 93).map((body) => 'sk-' + 'ant-api03-' + body)],
  ['OpenRouter', chars('0123456789abcdef', 64).map((body) => 'sk-' + 'or-v1-' + body)],
  ['GitHub classic', chars(alnum, 36).map((body) => 'ghp' + '_' + body)],
  ['GitHub fine-grained', chars(`${alnum}_`, 82).map((body) => 'github' + '_pat_' + body)],
  ['Google', chars(base64url, 35).map((body) => 'AI' + 'za' + body)],
  ['xAI', chars(alnum, 80).map((body) => 'xai' + '-' + body)],
  ['AWS', chars(UPPER + DIGITS, 16).map((body) => 'AK' + 'IA' + body)],
  ['Score MCP', mixed(base64url, 43).map((body) => 'scm' + '_' + body)],
  ['Score lead', mixed(base64url, 43).map((body) => 'orc' + '_' + body)],
  ['Score exchange', mixed(base64url, 43).map((body) => 'xtc' + '_' + body)],
]
export const shapedKey = fc.oneof(...KEY_SHAPES.map(([, key]) => key))

/** Anything a provider may use as a key: 16 to 512 visible ASCII characters, and no web address. */
export const anyKey = fc
  .array(fc.integer({ min: 0x21, max: 0x7e }), { minLength: 16, maxLength: 80 })
  .map((codes) => String.fromCharCode(...codes))
  .filter((key) => !key.includes('://'))

/** The lines of a private key: full ones, then a last one of any length. */
export const keyLines = fc
  .tuple(
    fc.array(mixed(`${alnum}+/`, 64), { minLength: 1, maxLength: 5 }),
    fc.integer({ min: 4, max: 60 }).chain((length) => mixed(alnum, length + 4)),
  )
  .map(([full, last]) => [...full, `${last}==`])
export const pemMarker = (which: 'BEGIN' | 'END', kind = '') =>
  `${'-'.repeat(5)}${which} ${kind}PRIVATE KEY${'-'.repeat(5)}`
