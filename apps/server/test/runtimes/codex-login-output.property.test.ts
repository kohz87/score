import fc from 'fast-check'
import { expect, test } from 'vitest'
import {
  deviceFailure,
  DevicePromptReader,
  signedInFrom,
  type DevicePrompt,
} from '../../src/runtimes/coding/codex-login-output.ts'
import { spawnCli } from '../../src/runtimes/coding/process.ts'
import { script, setupProcessTestLifecycle } from './coding-process-helpers.ts'

// RT.CX-1: what `codex login` prints is read by strict patterns, whatever it prints.
setupProcessTestLifecycle()

const ADDRESS = 'https://auth.openai.com/codex/device'
const read = (lines: readonly string[]): DevicePrompt | 'unknown' | null => {
  const reader = new DevicePromptReader()
  let last: DevicePrompt | 'unknown' | null = null
  for (const line of lines) last = reader.push(line)
  return last
}
const colour = fc
  .array(fc.integer({ min: 0, max: 107 }), { maxLength: 3 })
  .map((parts) => `\x1b[${parts.join(';')}m`)
const part = fc.string({
  unit: fc.constantFrom(...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'),
  minLength: 3,
  maxLength: 8,
})
const code = fc.tuple(part, part).map(([a, b]) => `${a}-${b}`)
const words = fc
  .array(fc.constantFrom('Welcome', 'to', 'Codex', 'Open', 'this', 'link', 'sign', 'in'), {
    maxLength: 8,
  })
  .map((list) => list.join(' '))

test('an address and a code come out whole, in any colours, between any harmless words', () => {
  fc.assert(
    fc.property(
      code,
      fc.integer({ min: 1, max: 99 }),
      fc.array(words),
      colour,
      colour,
      fc.boolean(),
      (typed, minutes, between, on, off, crlf) => {
        const end = crlf ? '\r' : ''
        const lines = [
          ...between,
          `   ${on}${ADDRESS}${off}${end}`,
          ...between,
          `2. Enter this one-time code ${on}(expires in ${minutes} minutes)${off}${end}`,
          `   ${on}${typed}${off}${end}`,
          'https://evil.example/later',
        ]
        expect(read(lines)).toEqual({ address: ADDRESS, code: typed, minutes })
      },
    ),
  )
})

test('whatever is printed, only an address of the one host and a code of the one shape come out', () => {
  const hostile = fc.oneof(
    fc.string({ unit: 'binary' }),
    code,
    fc.webUrl({ withQueryParameters: true, withFragments: true }),
    fc.constantFrom(
      ADDRESS,
      `${ADDRESS}?next=https://evil.example`,
      `${ADDRESS}#x`,
      'http://auth.openai.com/codex/device',
      'https://auth.openai.com.evil.example/codex/device',
      'https://auth.openai.com@evil.example/codex/device',
      'https://auth.openai.com:8443/codex/device',
      'https://auth.openai.com/../x',
      'https://auth.openai.com/%2e%2e/x',
      'https://auth.openai.com\\@evil.example/',
      'https://AUTH.openai.com/codex/device',
      'https://аuth.openai.com/codex/device',
      'javascript://auth.openai.com/%0aalert(1)',
      `${ADDRESS}\u202e`,
      '\x1b]8;;https://evil.example\x07Click\x1b]8;;\x07',
      'expires in 99 minutes',
    ),
  )
  fc.assert(
    fc.property(fc.array(hostile, { maxLength: 30 }), (lines) => {
      const got = read(lines)
      if (got === null || got === 'unknown') return
      const url = new URL(got.address)
      expect([url.origin, url.search, url.hash, url.username]).toEqual([
        'https://auth.openai.com',
        '',
        '',
        '',
      ])
      expect(url.href).toBe(got.address)
      expect(got.code).toMatch(/^[A-Z0-9]{3,8}-[A-Z0-9]{3,8}$/)
    }),
    { numRuns: 1000 },
  )
})

test.each([
  `${ADDRESS}?next=https://evil.example`,
  'http://auth.openai.com/codex/device',
  'https://auth.openai.com.evil.example/codex/device',
  'https://auth.openai.com@evil.example/codex/device',
  'https://auth.openai.com:8443/codex/device',
  'https://auth.openai.com/../x',
  'https://chatgpt.com/share/x',
  'javascript://auth.openai.com/x',
])('%s ends the reading, and a right one later does not help', (address) => {
  expect(read([address, ADDRESS, 'ABCD-12345'])).toBe('unknown')
  expect(read([ADDRESS, address, 'ABCD-12345'])).toBe('unknown')
})

test('a code before the address, inside a sentence or without its dash is not a code', () => {
  expect(read(['ABCD-12345', ADDRESS])).toBeNull()
  expect(read([ADDRESS, 'Your code is ABCD-12345', 'ABCD12345', 'abcd-12345'])).toBeNull()
})

test('a flood ends the reading instead of being read', () => {
  expect(read([...Array<string>(200).fill('x'), ADDRESS, 'ABCD-12345'])).toBe('unknown')
  expect(read(['x'.repeat(65 * 1024), ADDRESS, 'ABCD-12345'])).toBe('unknown')
})

test('cut anywhere on its way through the pipe, the prompt reads the same', async () => {
  const text = `Welcome\n1. Open\n   \x1b[94m${ADDRESS}\x1b[0m\n2. Code \x1b[90m(expires in 15 minutes)\x1b[0m\n   \x1b[94mABCD-12345\x1b[0m\n`
  const sent = async (cuts: number[]) => {
    const at = [0, ...cuts.map((cut) => cut % text.length).sort((a, b) => a - b), text.length]
    const pieces = at.slice(1).map((end, index) => text.slice(at[index], end))
    const reader = new DevicePromptReader()
    let got: unknown = null
    const run = spawnCli({
      ...script(
        `(async () => { for (const piece of ${JSON.stringify(pieces)}) { process.stdout.write(piece); await new Promise((r) => setTimeout(r, 3)) } })()`,
      ),
      parser: {
        stats: { unknown: 0, malformed: 0 },
        parse: (line) => {
          got = reader.push(line)
          return []
        },
      },
    })
    await run.done
    return got
  }
  await fc.assert(
    fc.asyncProperty(fc.array(fc.nat(), { minLength: 1, maxLength: 12 }), async (cuts) => {
      expect(await sent(cuts)).toEqual({ address: ADDRESS, code: 'ABCD-12345', minutes: 15 })
    }),
    { numRuns: 12 },
  )
}, 60_000)

test('signed in or not is said only when exit code and phrase agree', () => {
  expect(signedInFrom(0, 'Logged in using ChatGPT\n')).toBe('signed_in')
  expect(signedInFrom(0, '\x1b[32mLogged in using ChatGPT\x1b[0m\r\n')).toBe('signed_in')
  expect(signedInFrom(0, 'API key configured - sk-***abc\nnotice')).toBe('signed_in')
  expect(signedInFrom(1, 'WARNING: x\nNot logged in\n')).toBe('signed_out')
  expect(signedInFrom(0, 'Not logged in\n')).toBe('unknown')
  expect(signedInFrom(1, 'Logged in using ChatGPT\n')).toBe('unknown')
  expect(signedInFrom(null, 'Not logged in\n')).toBe('unknown')
  fc.assert(
    fc.property(fc.option(fc.integer()), fc.string({ unit: 'binary' }), (exitCode, text) => {
      expect(signedInFrom(exitCode, text)).toBe('unknown')
    }),
  )
})

test('the program’s errors become one of three words', () => {
  expect(deviceFailure('Error: device code login is not enabled for this server')).toBe('refused')
  expect(deviceFailure('Error: device auth failed with status 403 Forbidden')).toBe('refused')
  expect(deviceFailure('Error: device auth timed out after 15 minutes')).toBe('expired')
  expect(deviceFailure('Error: device auth failed with status 500')).toBe('failed')
  fc.assert(
    fc.property(fc.string(), (text) => {
      expect(['refused', 'expired', 'failed']).toContain(deviceFailure(text))
    }),
  )
})
