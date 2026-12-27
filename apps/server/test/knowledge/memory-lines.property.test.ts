import fs from 'node:fs'
import path from 'node:path'
import fc from 'fast-check'
import { afterEach, expect, test } from 'vitest'
import {
  factsOf,
  hashOfFact,
  linesOf,
  saysFact,
  withFact,
  withoutFact,
} from '../../src/knowledge/memory/lines.ts'
import { parseNote } from '../../src/knowledge/note.ts'
import { type Harness } from './helpers.ts'
import { lookAt, memoryWorld, tell } from './memory-helpers.ts'

// A fact is found again wherever it is listed: `factsOf` and what takes one out or corrects it cut a note at the same line ends.

let h: Harness | undefined
afterEach(async () => {
  await h?.cleanup()
  h = undefined
})
const ENDS = ['\n', '\r\n', '\r', '\v', '\f', ...[0x85, 0x2028, 0x2029].map((one) => String.fromCharCode(one))] // prettier-ignore
const line = fc.constantFrom(
  '- a',
  '* a',
  'a',
  '- b',
  '1. c',
  '- [x] d',
  '',
  '  - b',
  '---',
  'x: 1',
)
const note = fc
  .tuple(
    fc.constantFrom('', '---\nread: always\n---\n'),
    fc.array(fc.tuple(line, fc.constantFrom(...ENDS)), { minLength: 1, maxLength: 8 }),
    fc.boolean(),
  )
  .map(([front, lines, isOpen]) => {
    const text = lines.flat()
    return front + (isOpen ? text.slice(0, -1) : text).join('')
  })

test('taken out it is gone, and every other line is as it was', () => {
  fc.assert(
    fc.property(note, fc.nat(7), (raw, n) => {
      const facts = factsOf(raw)
      if (facts.length === 0) return
      const fact = facts[n % facts.length]!
      const next = withoutFact(raw, hashOfFact(fact))
      expect(saysFact(next, hashOfFact(fact))).toBe(false)
      expect(factsOf(next)).toEqual(facts.filter((one) => one !== fact))
      expect(parseNote(next).prefix).toBe(parseNote(raw).prefix)
    }),
    { numRuns: 5000 },
  )
})

test('corrected, only its words change: its mark, its end and all other lines stay', () => {
  fc.assert(
    fc.property(note, fc.nat(7), (raw, n) => {
      const facts = factsOf(raw)
      if (facts.length === 0) return
      const fact = facts[n % facts.length]!
      const next = withFact(raw, hashOfFact(fact), 'NEW')
      fc.pre(parseNote(next).prefix === parseNote(raw).prefix)
      expect(factsOf(next)).toEqual(facts.map((one) => (one === fact ? 'NEW' : one)))
      expect(linesOf(next)).toHaveLength(linesOf(raw).length)
      expect(next.replaceAll('NEW', fact)).toBe(raw)
    }),
    { numRuns: 5000 },
  )
})

test('written again while it is forgotten: that is said, never “forgotten”', async () => {
  h = await memoryWorld()
  const { path: rel } = await tell(h, 'SECRET')
  const vault = h.vault as unknown as { forgetInScore(...all: unknown[]): Promise<void> }
  const inScore = vault.forgetInScore.bind(h.vault)
  const file = path.join(h.vaultDir, rel)
  vault.forgetInScore = async (...all) => {
    fs.appendFileSync(file, '- SECRET\n')
    await inScore(...all)
  }
  await expect(h.vault.forgetFact(rel, hashOfFact('SECRET'))).rejects.toMatchObject({ code: 'not_forgotten' }) // prettier-ignore
  await expect(h.vault.forgetNote(rel)).rejects.toMatchObject({ code: 'not_forgotten' })
  vault.forgetInScore = inScore
  expect(await h.vault.forgetFact(rel, hashOfFact('SECRET'))).toBe(true)
  expect(lookAt(h)!.files.flatMap(({ body }) => factsOf(body))).not.toContain('SECRET')
})
