import { SignInAddressSchema, SignInCodeSchema, type CodingSignedIn } from '@score/contract'

// What `codex login status` and `codex login --device-auth` print, read by strict patterns (RT.CX-1). Checked against
// OpenAI's public source of 0.170.0. Nothing the program printed leaves this file but the checked address and code.

/** Colours only. Any other escape stays, and a line that still has one is not read. */
// eslint-disable-next-line no-control-regex -- the escape character is what is looked for
const COLOUR = /\x1b\[[0-9;]{0,16}m/g
const PRINTABLE = /^[\x20-\x7e]*$/
const MAX_LINE = 1000

function plain(line: string): string | null {
  if (line.length > MAX_LINE) return null
  const text = line.replace(COLOUR, '').replace(/\r$/, '').trim()
  return PRINTABLE.test(text) ? text : null
}

const WITH_CHATGPT = 'Logged in using ChatGPT'
const SIGNED_IN = new Set([
  WITH_CHATGPT,
  'Logged in using access token',
  'Logged in using personal access token',
  'Logged in using workload identity',
  'Logged in using Amazon Bedrock API key',
  'Logged in using Amazon Bedrock AWS access keys',
])
/** With an API key the line ends in a part of the key, which is not looked at. */
const SIGNED_IN_WITH_KEY = ['API key configured - ', 'Logged in using an API key - ']

/** As what it says it is signed in; `other`: with a key or an access of another kind, for which no plan pays (RT.R3-30). */
export type CodexAccount = 'chatgpt' | 'other' | 'signed_out' | 'unknown'

/** Exit code and phrase have to agree; anything else is "couldn't check", never a guess. */
export function accountFrom(exitCode: number | null, output: string): CodexAccount {
  const lines = output
    .slice(0, 64 * 1024)
    .split('\n')
    .map(plain)
  if (exitCode === 1 && lines.includes('Not logged in')) return 'signed_out'
  const said = lines.filter(
    (line) =>
      line !== null &&
      (SIGNED_IN.has(line) || SIGNED_IN_WITH_KEY.some((start) => line.startsWith(start))),
  )
  if (exitCode !== 0 || said.length === 0) return 'unknown'
  return said.every((line) => line === WITH_CHATGPT) ? 'chatgpt' : 'other'
}
export function signedInFrom(exitCode: number | null, output: string): CodingSignedIn {
  const account = accountFrom(exitCode, output)
  return account === 'signed_out' || account === 'unknown' ? account : 'signed_in'
}

export interface DevicePrompt {
  address: string
  code: string
  /** How long the program says the code is valid, or null. */
  minutes: number | null
}

const MAX_LINES = 200
const MAX_CHARS = 64 * 1024

/**
 * Reads the program's lines one by one until it has an address and, after it, a code, each alone on its line. Once it
 * has given a prompt or met something hostile it reads nothing more, so nothing printed later can change what is shown.
 */
export class DevicePromptReader {
  #address: string | null = null
  #minutes: number | null = null
  #lines = 0
  #chars = 0
  #end: DevicePrompt | 'unknown' | null = null

  /** The prompt when it is complete, `unknown` when this output is not one to trust, null while neither is sure. */
  push(line: string): DevicePrompt | 'unknown' | null {
    this.#end ??= this.#read(line)
    return this.#end
  }

  #read(line: string): DevicePrompt | 'unknown' | null {
    this.#lines += 1
    this.#chars += line.length
    if (this.#lines > MAX_LINES || this.#chars > MAX_CHARS) return 'unknown'
    const text = plain(line)
    if (text === null) return null
    // A line that is one address has to be the right one, and there is only one.
    if (/^[a-z][a-z0-9+.-]*:\/\/\S*$/i.test(text)) {
      if (this.#address !== null || !SignInAddressSchema.safeParse(text).success) return 'unknown'
      this.#address = text
      return null
    }
    const minutes = /\bexpires in (\d{1,2}) minutes?\b/.exec(text)?.[1]
    if (minutes !== undefined && Number(minutes) > 0) this.#minutes ??= Number(minutes)
    if (this.#address === null || !SignInCodeSchema.safeParse(text).success) return null
    return { address: this.#address, code: text, minutes: this.#minutes }
  }
}

/** Why the program gave up, from its error text: a closed set, so the text itself is never passed on. */
export function deviceFailure(errors: string): 'refused' | 'expired' | 'failed' {
  if (/device auth timed out/.test(errors)) return 'expired'
  if (
    /device code login is not enabled|device (?:auth|code request) failed with status 40[13]\b/.test(
      errors,
    )
  )
    return 'refused'
  return 'failed'
}
