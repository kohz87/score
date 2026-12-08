import fc from 'fast-check'
import { expect, test } from 'vitest'
import { createClaudeParser } from '../../src/runtimes/coding/claude.ts'

// Fixed bug (3.8.2, 8dba4565): Claude Code 2.1.311 print-mode notices marked every step failed. They are not a failure
// before the result; a loss names only a plain-identifier kind, never the record's content.

const success = JSON.stringify({
  type: 'result',
  subtype: 'success',
  is_error: false,
  result: 'Done.',
})
const system = (extra: object) => JSON.stringify({ type: 'system', ...extra })
const lostOf = (lines: string[]): string | null => {
  const parser = createClaudeParser()
  for (const line of lines) parser.parse(line)
  return parser.lossReason?.() ?? null
}

const notices = ['thinking_tokens', 'permission_denied', 'background_tasks_changed']

test('the three print-mode notices never make a turn lost, with any payload, before the result', () => {
  fc.assert(
    fc.property(
      fc.constantFrom(...notices),
      fc.dictionary(
        fc.stringMatching(/^[a-z_]{1,10}$/),
        fc.oneof(fc.integer(), fc.string({ maxLength: 8 }), fc.constant(null)),
      ),
      (subtype, payload) => {
        fc.pre(!('subtype' in payload) && !('type' in payload) && !('is_error' in payload))
        expect(lostOf([system({ ...payload, subtype }), success])).toBeNull()
      },
    ),
    { numRuns: 60 },
  )
})

test('the same notices after the result are a loss that names the kind and says so', () => {
  for (const subtype of notices)
    expect(lostOf([success, system({ subtype })])).toContain(
      `(system/${subtype}, after the result)`,
    )
})

test('an unknown subtype is named only when it is a plain identifier; its content never appears', () => {
  fc.assert(
    fc.property(
      fc.string({ maxLength: 30 }),
      fc.stringMatching(/^[A-Za-z]{8,16}$/),
      (subtype, secret) => {
        const lost = lostOf([
          system({ subtype: `zz_${subtype.replace(/[^a-z0-9_]/g, '')}x`, secret }),
          success,
        ])!
        expect(lost).not.toBeNull()
        expect(lost).not.toContain(secret)
        const bad = lostOf([system({ subtype: `Bad ${subtype}!`, secret }), success])!
        expect(bad).toContain('(system)')
      },
    ),
    { numRuns: 60 },
  )
})
