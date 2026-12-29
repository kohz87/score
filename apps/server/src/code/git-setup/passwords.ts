import path from 'node:path'
import { mayHoldKeys } from '../copies/keys-in.ts'
import { mayHoldKey } from '../remote/find-keys.ts'

// What looks like a key or a password in a text (decision 258). Pure. Only the shape of a real key says for sure that a file is private.
// The rest is a wide net: it takes much that is harmless, and nobody can make it find everything. So it never decides for the person;
// it only says what to look at first.

export type Secret = 'key' | 'password'
export interface Found {
  /** `shape`: a real key is in it. `key`: a file of a program that signs in, with its sign-in. */
  sure: 'shape' | 'key' | null
  /** What the wide net says. */
  maybe: Secret | null
}

const CODE = new Set('.ts .tsx .mts .cts .js .jsx .mjs .cjs .vue .svelte .py .rb .go .rs .java .kt .kts .cs .c .h .cc .cpp .hpp .m .mm .swift .scala .php .pl .lua .r .dart .ex .exs .erl .clj .hs .sql .css .scss .less .html .htm .ejs .erb .prisma .proto .graphql'.split(' ')) // prettier-ignore
const isCode = (name: string) => CODE.has(path.extname(name).toLowerCase())

const BEGINS =
  /\b(?:glpat-|gh[a-z]_|github_pat_|xox[a-z]-|[srp]k_(?:live|test)_|npm_|hf_)([\w-]{16})/g
/** What begins as a private key does, or a certificate, inside of a line of Base64, as in the settings of Kubernetes. */
const WRAPPED = /LS0tLS1CRUdJTi[A-Za-z0-9+/]{20,40}/g
const isWrappedKey = ([text]: RegExpMatchArray) =>
  Buffer.from(text, 'base64').toString('latin1').includes('PRIVATE KEY')
/** Files of programs that sign in, by their names, and how a sign-in looks in them. */
const SIGN_INS: readonly (readonly [RegExp, RegExp])[] = [
  [
    /(?:^|\/)\.npmrc$/,
    /^[^#;\n]{0,300}_(?:auth|authToken|password)[ \t]{0,5}=[ \t]{0,5}(?!["']?\$\{)\S/m,
  ],
  [
    /(?:^|\/)(?:\.docker\/config\.json|\.dockercfg)$/,
    /"(?:auth|identitytoken)"\s{0,5}:\s{0,5}"[^"]/,
  ],
  [
    /(?:^|\/)(?:\.kube\/config|kubeconfig)$/,
    /^[ \t-]{0,40}(?:token|password|client-key-data):[ \t]{0,5}\S/m,
  ],
]
/** The sign-ins of a program: a long value that a machine made, under such a name. Words of a page have none. */
const TOKENS =
  /"[\w-]{0,40}(?:token|key|secret|auth|password)"\s{0,5}:\s{0,5}"(?=[^"\s\d]{0,200}\d)[^"\s]{16}/i

const BEGINS_AS_KEY = ['feedfeed', 'cececece', '03d9a29a', Buffer.from('PuTTY-User-Key-File-').toString('hex')] // prettier-ignore
/** After the length: the plain kinds of private key, a store of keys, and a private key under a password. */
const KEY_BYTES = /^(?:020100(?:30|02)|020101(?:30|04)|02010330|30(?:[0-7].|81..|82.{4})06(?:092a864886f70d0105|0a2a864886f70d010c01))/ // prettier-ignore
/** A file that is a key in bytes, and no text. */
function isKeyBytes(bytes: Buffer): boolean {
  const start = bytes.toString('hex', 0, 40)
  if (BEGINS_AS_KEY.some((one) => start.startsWith(one))) return true
  if (bytes[0] !== 0x30 || bytes.length < 20) return false
  const wide = bytes[1]! - 0x80
  if (wide > 3) return false
  const from = wide > 0 ? 2 + wide : 2
  const length = wide > 0 ? bytes.readUIntBE(2, wide) : bytes[1]!
  return length === bytes.length - from && KEY_BYTES.test(start.slice(from * 2))
}
const PASS = 'passw(?:or)?d|passphrase|passcode|pwd|kennwort|(?<![a-z])pass(?![a-z])'
const WORD = new RegExp(`${PASS}|secret|token|credential|\\b_?auth(?![a-z])|(?:api|access|private|signing|encryption|[a-z])[_-]key(?![a-z])|(?:api|access|private|signing|encryption)key`, 'gi') // prettier-ignore
/** Right before the word: the middle of a sum in letters and digits, or a choice between two words. */
const NO_NAME = /^(?=\D*\d)[A-Za-z0-9+/]{24}$|\?\s{0,5}["'`][\w-]*$/
/** From such a word on: the end of the name, perhaps a type, a sign for "is", and the value. */
const VALUE =
  /^([\w-]{3,60})(?:\\{0,3}["'`\]*]){0,3}[ \t]{0,5}(?::[ \t]{0,3}\w{1,20}[ \t]{0,3}=|:=|=>|[:=]={0,2}|(?:is|was)(?=[ \t]))[ \t]{0,5}(?:[@$bruf]{0,2}\\{0,3}(["'`])([^"'`\r\n]{0,200})|([^\s"'`,;]{1,200}))/i
const IS_PASSWORD = new RegExp(`^(?:${PASS})`, 'i')
/** After the word for a password: a name of something about it. */
const ABOUT = /^[_-]?(?:hint|polic|field|input|label|len|min|max|reset|type|name|url|uri|path|file|dir|rule|reg|pattern|err|mess|msg|hash|place|confirm|requ|visib|chang|expir|stren|title|text|help|id|ref|form|page|screen|prompt|age|enab|manag|encod|valid|gener|less|protect|toggle|show|hide|kind|format|count|column|class|key)/i // prettier-ignore

/** Other ways to write it. The value of each is in the first group. */
const AS_VALUE = [
  `\\b\\w{0,30}(?:define|set\\w{0,20}|put\\w{0,20}|add\\w{0,20})[ \\t]{0,3}\\([ \\t]{0,3}["'\`][\\w.:-]{0,60}(?:${PASS})["'\`][ \\t]{0,3},[ \\t]{0,3}["'\`]([^"'\`\\r\\n]{1,200})`,
  `<[\\w:.-]{0,60}(?:${PASS})s?(?:\\s[^<>]{0,200})?>\\s{0,20}([^<>\\s][^<>]{0,200})</`,
  `(?:key|name)\\s{0,3}=\\s{0,3}["'][^"'<>]{0,60}(?:${PASS})["']\\s{1,20}value\\s{0,3}=\\s{0,3}["']([^"'<>]{1,200})`,
  `<key>[^<>]{0,60}(?:${PASS})</key>\\s{0,40}<string>([^<>]{1,200})<`,
  `\\blogin\\s{1,5}\\S{1,100}\\s{1,5}password\\s{1,5}(\\S{1,200})`,
  `^[ \\t]{0,20}(?:ENV|ARG)[ \\t]{1,5}\\w{0,60}(?:${PASS})[ \\t]{1,5}["']?([^\\s"']{1,200})`,
  `\\s--?(?:${PASS})[ \\t=]{1,3}["']?([^\\s"'-][^\\s"']{0,200})`,
  `\\bcurl\\b[^\\n]{0,200}\\s(?:-u|--user)[ \\t=]{0,3}["']?[^\\s:"']{1,100}:([^\\s"']{1,200})`,
  `\\b(?:identified[ \\t]{1,5}by|password)[ \\t]{1,5}'([^'\\r\\n]{1,200})'`,
].map((one) => new RegExp(one, 'gim'))
/** `Server=db;Password=…;` and `?password=…`. */
const IN_LINE = new RegExp(`[;"'?&][ \\t]{0,3}(?:${PASS})[ \\t]{0,3}=[ \\t]{0,3}([^;"'\`\\s<>&]{1,200})`, 'gi') // prettier-ignore
const IN_ADDRESS = /:\/\/[^\s/@:"'`]{0,100}:([^\s@/"'`]{1,200})@[\w.-]/g
const IN_HEADER = /\b(?:basic|bearer)[ \t]{1,5}([\w+/.=-]{16,200})/gi

/** The place of a value and not one itself. */
const TEMPLATE = /\$\{|\{\{|\$\(|^<[^<>]*>$|^[[({]|^process\.|\benv[.([]|^%[sdv]$|^%\w+%$|^[|>][-+]?$|^\.{3}|^…|^\$[A-Z_][A-Z0-9_]*$|^\*+$|^[)\]}+]/ // prettier-ignore
const TYPE = /^(?:true|false|null|nil|none|undefined|string|str|text|required|optional|yes|no|on|off|number|bool|boolean|any|unknown)$/i // prettier-ignore
const MEMBER = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/
/** A version, an address, a call or a name of something else. */
const OTHER = /^[~^<>=v]*\d+(?:\.\d+)+|^https?:|^[./~]|\(|^\d+$/
const NAMED = /^[a-z]+(?:[-_.:/]?[a-z]+)*[-_.]?\d{0,4}$/
/** Whether it was made by a machine, or by somebody who had to put a number in it. */
const isMixed = (value: string) =>
  value.length > 5 && /[a-z]/i.test(value) && /\d/.test(value) && !OTHER.test(value)

const isNoValue = (value: string) => value === '' || TEMPLATE.test(value) || TYPE.test(value)
/** In a program a value without quotes is a name of something. */
const mayBePassword = (value: string, isQuoted: boolean, inCode: boolean) =>
  !isNoValue(value) && (isQuoted || !inCode)
const mayBeKey = (value: string, isQuoted: boolean, inCode: boolean) =>
  value.length > 5 &&
  !isNoValue(value) &&
  !/\s/.test(value) &&
  (isQuoted || !(inCode || MEMBER.test(value))) &&
  isMixed(value) &&
  !NAMED.test(value)
/** The first thing in it that may be one. */
function maybeIn(text: string, inCode: boolean): Secret | null {
  for (const { index } of text.matchAll(WORD)) {
    if (NO_NAME.test(text.slice(Math.max(0, index - 24), index))) continue
    const [, name, quote, quoted, bare] = VALUE.exec(text.slice(index, index + 300)) ?? []
    if (name === undefined) continue
    const value = (quoted ?? bare ?? '').replace(/\\{1,3}$/, '').trim()
    const isQuoted = quote !== undefined
    const word = IS_PASSWORD.exec(name)?.[0]
    if (word === undefined) {
      if (mayBeKey(value, isQuoted, inCode)) return 'key'
    } else if (!ABOUT.test(name.slice(word.length))) {
      if (mayBePassword(value, isQuoted, inCode)) return 'password'
    } else if (mayBeKey(value, isQuoted, inCode)) return 'password'
  }
  for (const one of [...AS_VALUE, IN_LINE, IN_ADDRESS])
    for (const [, value] of text.matchAll(one)) if (!isNoValue(value!.trim())) return 'password'
  for (const [, value] of text.matchAll(IN_HEADER)) if (mayBeKey(value!, true, inCode)) return 'key'
  return null
}

/** As text, whichever way its signs are written; null: it isn't one. */
function textOf(bytes: Buffer): string | null {
  const wide = (from: number, isBig: boolean) => {
    const even = bytes.subarray(from, bytes.length - ((bytes.length - from) % 2))
    return (isBig ? Buffer.from(even).swap16() : even).toString('utf16le')
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return wide(2, false)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return wide(2, true)
  const start = bytes.subarray(0, 8000)
  if (!start.includes(0)) return bytes.toString('utf8')
  const zeros: [number, number] = [0, 0]
  start.forEach((byte, n) => void (byte === 0 && (zeros[(n % 2) as 0 | 1] += 1)))
  const [first, second] = zeros
  const many = start.length / 5
  if (second > many && first < second / 10) return wide(0, false)
  return first > many && second < first / 10 ? wide(0, true) : null
}

/** One look is at a part of this size, so that a large file holds nobody up; the parts overlap by more than any one finding. */
const PART = 64 * 1024
const OVERLAP = 1024
const NET_MAX = 8 * 1024 * 1024
function* partsOf(text: string): Generator<string> {
  for (let at = 0; at === 0 || at + OVERLAP < text.length; at += PART)
    yield text.slice(at, at + PART + OVERLAP)
}
/** Settings of coding programs: by the strict rule of decision 241, as for a file that is brought along. */
const SETTINGS = /(?:^|\/)(?:\.mcp\.json|\.(?:claude|codex)\/(?:.*\/)?[^/]+\.(?:json|toml))$/

/** `pause` is waited for between the parts. */
export async function findSecrets(
  name: string,
  bytes: Buffer,
  pause: () => Promise<void> | void = () => undefined,
): Promise<Found> {
  if (isKeyBytes(bytes)) return { sure: 'shape', maybe: null }
  const text = textOf(bytes)
  const isSignIn = /(?:^|\/)auth\.json$/i.test(name)
  const inCode = isCode(name)
  const signsIn = SIGN_INS.find(([file]) => file.test(name))?.[1]
  let [isKey, maybe]: [boolean, Secret | null] = [false, null]
  // Of what is no text only the shapes of real keys are looked for, in either way of writing.
  for (const part of partsOf(text ?? bytes.toString('latin1'))) {
    if (mayHoldKey(Buffer.from(part, text === null ? 'latin1' : 'utf8')))
      return { sure: 'shape', maybe: null }
    if ([...part.matchAll(WRAPPED)].some(isWrappedKey)) return { sure: 'shape', maybe: null }
    for (const [, rest] of part.matchAll(BEGINS))
      if (/\d/.test(rest!) && /[A-Z]/.test(rest!) && /[a-z]/.test(rest!))
        return { sure: 'shape', maybe: null }
    if (isSignIn && TOKENS.test(part)) return { sure: 'shape', maybe: null }
    if (text !== null) {
      isKey ||= signsIn?.test(part) ?? false
      // Such a large text is data, and the net would take minutes for a few of them.
      if (text.length <= NET_MAX) maybe ??= maybeIn(part, inCode)
    }
    await pause()
  }
  if (SETTINGS.test(name) && text !== null && (text.length > PART || mayHoldKeys(name, text)))
    maybe ??= 'key'
  return isKey ? { sure: 'key', maybe: null } : { sure: null, maybe }
}
