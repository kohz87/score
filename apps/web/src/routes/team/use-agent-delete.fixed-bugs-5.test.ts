import fc from 'fast-check'
import { expect, test } from 'vitest'
import { typedMatches } from './use-agent-delete.ts'

// Fixed-bugs-5 (3.7.1, 1d9da0a4): the typed name of the remove-agent confirm ignores case and stray spaces, because
// tablet keyboards capitalise the first letter; a different name still does not match.

const agentId = fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/)
const spaces = fc.stringMatching(/^[ \t]{0,4}$/)
const runs = { numRuns: 100 }

test('the agent name matches however it is capitalised and with spaces around it', () => {
  fc.assert(
    fc.property(
      agentId,
      spaces,
      spaces,
      fc.array(fc.boolean(), { minLength: 16, maxLength: 16 }),
      (id, before, after, flips) => {
        const cased = [...id].map((c, i) => (flips[i] ? c.toUpperCase() : c)).join('')
        expect(typedMatches(`${before}${cased}${after}`, id)).toBe(true)
      },
    ),
    runs,
  )
})

test('a tablet keyboard’s capitalised first letter matches', () => {
  fc.assert(
    fc.property(agentId, (id) => {
      expect(typedMatches(id.charAt(0).toUpperCase() + id.slice(1), id)).toBe(true)
    }),
    runs,
  )
})

test('a different name, a missing letter or a space inside the name does not match', () => {
  fc.assert(
    fc.property(agentId, agentId, (id, other) => {
      fc.pre(id.toLowerCase() !== other.toLowerCase())
      expect(typedMatches(other, id)).toBe(false)
      expect(typedMatches(id.slice(0, -1), id)).toBe(false)
      expect(typedMatches(`${id} x`, id)).toBe(false)
      if (id.length > 1) expect(typedMatches(`${id.slice(0, 1)} ${id.slice(1)}`, id)).toBe(false)
    }),
    runs,
  )
})

test('an empty or blank entry never matches a real name', () => {
  fc.assert(
    fc.property(agentId, spaces, (id, blank) => {
      expect(typedMatches(blank, id)).toBe(false)
    }),
    runs,
  )
})
