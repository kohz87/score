import fc from 'fast-check'
import { expect, test } from 'vitest'
import { redactKeys } from '../../src/redact-keys.ts'
import { registerKnownSecret } from '../../src/redact.ts'
import { toolText } from '../../src/runtimes/score/tools/tool-text.ts'
import { madeUpKey } from './files-helpers.ts'

const key = fc
  .string({ unit: fc.constantFrom(...'abcXYZ0189'), minLength: 36, maxLength: 36 })
  .map(madeUpKey)
const HALF = 32_768
const LEFT_OUT = /\n\[… (at least )?(\d+) bytes left out …\](?:\n|$)/

test('a tool result holds no key, whatever is cut, and says how much was left out (R3-5a)', () => {
  const filler = fc.constantFrom('a b ', 'é ', '漢 ', '🙂 ', 'x\n', '\u0000 ')
  const place = fc.oneof(
    fc.integer({ min: HALF - 60, max: HALF + 10 }),
    fc.integer({ min: 0, max: 140_000 }),
  )
  let cuts = 0
  fc.assert(
    fc.property(
      filler,
      fc.integer({ min: 0, max: 150_000 }),
      fc.array(fc.tuple(key, place, fc.boolean()), { maxLength: 4 }),
      fc.uint8Array({ maxLength: 40 }),
      fc.boolean(),
      (fill, size, keys, junk, cut) => {
        const parts = fill.repeat(Math.ceil(size / Buffer.byteLength(fill))).split(/(?<=[ \n])/)
        // Between two pieces of the filler, so one key never lands inside another.
        for (const [one, where, fromEnd] of keys) {
          const index = Math.floor(where / Buffer.byteLength(fill))
          parts.splice(fromEnd ? Math.max(0, parts.length - index) : index, 0, `${one} `)
        }
        const bytes = Buffer.concat([Buffer.from(junk), Buffer.from(` ${parts.join('')}`)])
        const result = toolText(bytes, redactKeys, { cut })
        for (const [one] of keys)
          for (const piece of [one.slice(0, 20), one.slice(-20)])
            expect(result.includes(piece)).toBe(false)

        const whole = bytes.subarray(0, cut ? Math.max(0, bytes.length - 512) : bytes.length)
        const clean = Buffer.from(redactKeys(whole.toString('utf8')))
        if (clean.length <= 65_536 && !cut) {
          expect(result === clean.toString('utf8')).toBe(true)
          return
        }
        cuts += 1
        const found = LEFT_OUT.exec(result)
        if (found === null) throw new Error('The result does not say what was left out')
        expect(found[1]).toBe(cut ? 'at least ' : undefined)
        const kept = Buffer.byteLength(result) - Buffer.byteLength(found[0])
        expect(kept).toBeLessThanOrEqual(65_536)
        expect(Number(found[2])).toBe(clean.length - kept + bytes.length - whole.length)
        const start = Buffer.from(result.slice(0, found.index))
        const end = Buffer.from(result.slice(found.index + found[0].length))
        expect(start.equals(clean.subarray(0, start.length))).toBe(true)
        expect(end.equals(clean.subarray(clean.length - end.length))).toBe(true)
        if (clean.length > 65_536)
          for (const part of [start, end]) expect(part.length).toBeGreaterThan(HALF - 4)
      },
    ),
    { numRuns: 120 },
  )
  expect(cuts).toBeGreaterThan(30)
}, 60_000)

test('half a key at the end of output the sandbox cut is gone', () => {
  const one = madeUpKey('Zz9')
  for (const kept of [5, 20, 39]) {
    const bytes = Buffer.from('a '.repeat(500_000) + one.slice(0, kept))
    expect(toolText(bytes, redactKeys, { cut: true })).not.toContain(one.slice(0, 5))
    // Without the rule it would still be there.
    expect(toolText(bytes, redactKeys)).toContain(one.slice(0, 5))
  }
})

test('a whole key that the shortened end of cut output would halve is gone too', () => {
  const pem = `-----BEGIN PRIVATE KEY-----\n${'Ab1/'.repeat(16)}\n${'Cd2+'.repeat(16)}\n-----END PRIVATE KEY-----\n`
  const held = `made-up-held-key-${'q7'.repeat(40)}`
  registerKnownSecret(held)
  let halved = 0
  fc.assert(
    fc.property(
      fc.constantFrom(madeUpKey('Zz9'), held, pem),
      fc.integer({ min: 0, max: 700 }),
      fc.constantFrom('', 'é', 'some words '),
      (one, after, before) => {
        const bytes = Buffer.from(`${before.repeat(80)}\n${one}${' '.repeat(after)}`)
        const text = toolText(bytes, redactKeys, { cut: true })
        for (let at = 0; at + 12 <= one.length; at += 1) {
          const piece = one.slice(at, at + 12)
          if (!piece.includes('PRIVATE') && !piece.includes('---'))
            expect(text).not.toContain(piece)
        }
        if (after < 512 && after + one.length > 512) halved += 1
      },
    ),
    { numRuns: 300 },
  )
  expect(halved).toBeGreaterThan(20)
})
