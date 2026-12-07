import fc from 'fast-check'
import { expect, test } from 'vitest'
import { shownCommand } from '../../src/domain/orchestration/checks.ts'

// Fixed bug (3.13, 3580eeca): the oracle's command was shown and stored unredacted and uncapped, so a token typed into
// it reached a page, a history row and the lead.

const secretBody = fc.stringMatching(/^[A-Za-z0-9_-]{16,43}$/)

test('a Score bearer token in any argument never appears in the shown command', () => {
  fc.assert(
    fc.property(
      fc.array(fc.stringMatching(/^[a-z]{1,8}$/), { maxLength: 3 }),
      secretBody,
      (words, body) => {
        const shown = shownCommand(['curl', ...words, `scm_${body}`])
        expect(shown).not.toContain(body)
        expect(shown).toContain('[redacted]')
      },
    ),
    { numRuns: 60 },
  )
})

test('the shown command is capped, and cutting never exposes a prefix of a secret', () => {
  fc.assert(
    fc.property(fc.integer({ min: 20, max: 300 }), secretBody, (cap, body) => {
      const shown = shownCommand(['echo', 'x'.repeat(cap - 20), `scm_${body}`], cap)
      expect(shown.length).toBeLessThanOrEqual(cap + 1)
      expect(shown).not.toContain(body.slice(0, 8))
    }),
    { numRuns: 60 },
  )
})
