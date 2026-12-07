import fc from 'fast-check'
import { expect, test } from 'vitest'
import { parseLogLine } from '../../src/domain/logs.ts'

const filler = fc.integer({ min: 1990, max: 1999 })
const secret = `sk-${'A'.repeat(120)}`

test('a raw log line redacts a secret before the 2000-character cut (property)', () => {
  fc.assert(
    fc.property(filler, (length) => {
      const message = parseLogLine(`${'a'.repeat(length)} ${secret}`).message
      expect(message).not.toContain('sk-')
      expect(message).not.toContain(secret.slice(0, 20))
    }),
    { numRuns: 15 },
  )
})

test('a JSON log message redacts a secret before the 2000-character cut (property)', () => {
  fc.assert(
    fc.property(filler, (length) => {
      const message = parseLogLine(
        JSON.stringify({ msg: `${'a'.repeat(length)} ${secret}` }),
      ).message
      expect(message).not.toContain('sk-')
      expect(message).not.toContain(secret.slice(0, 20))
    }),
    { numRuns: 15 },
  )
})
