import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { foreignOwned, foreignOwnedMessage } from '../../../src/hermes/live/profile-management.ts'

// Fixed-bugs-5 (3.7.4 review, c7bffadd): the chown command quotes any folder name safely; the example shows plain,
// bounded text; and only a folder another user owns that still holds entries blocks a delete.

const runs = { numRuns: 100 }

test('the quoted folder in the chown command decodes back to the folder, whatever it contains', () => {
  fc.assert(
    fc.property(
      fc.string({ minLength: 1, maxLength: 60 }),
      fc.string({ maxLength: 40 }),
      (home, rest) => {
        const message = foreignOwnedMessage(home, `${home}/${rest}`)
        const found = /chown -R \S+: ('(?:[^']|'\\'')*') — then/.exec(message)
        expect(found, message).not.toBeNull()
        const decoded = found![1]!.slice(1, -1).replaceAll(`'\\''`, `'`)
        expect(decoded).toBe(home)
      },
    ),
    runs,
  )
})

test('the example is plain text without control characters and at most 120 characters', () => {
  fc.assert(
    fc.property(fc.string({ maxLength: 400 }), (rest) => {
      const message = foreignOwnedMessage('/p', `/p/x/${rest}`)
      const example = /for example (.*), made by its Docker sandbox/s.exec(message)![1]!
      expect([...example].length).toBeLessThanOrEqual(120)
      // eslint-disable-next-line no-control-regex -- the point is that none are left
      expect(example).not.toMatch(/[\u0000-\u001f\u007f]/)
    }),
    runs,
  )
})

test('only a foreign-owned folder with entries blocks, wherever it sits; a foreign empty one or a clean tree does not', () => {
  fc.assert(
    fc.property(
      fc.array(fc.stringMatching(/^[a-z]{1,6}$/), { minLength: 1, maxLength: 4 }),
      fc.boolean(),
      (names, filled) => {
        const home = mkdtempSync(join(tmpdir(), 'score-foreign-prop-'))
        try {
          const folder = join(home, ...names)
          mkdirSync(folder, { recursive: true })
          if (filled) writeFileSync(join(folder, 'f'), 'x')
          const me = process.getuid!()
          expect(foreignOwned(home, me)).toBeNull()
          // Everyone else's folders: the first one holding entries is named (the walk is breadth-first, so the top one).
          const found = foreignOwned(home, me + 1)
          if (names.length > 1 || filled) expect(found).toBe(join(home, names[0]!))
          else expect(found).toBeNull()
        } finally {
          rmSync(home, { recursive: true, force: true })
        }
      },
    ),
    { numRuns: 30 },
  )
})
