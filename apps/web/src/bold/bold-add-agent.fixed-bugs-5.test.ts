import fc from 'fast-check'
import { expect, test } from 'vitest'
import { addBlockReasons } from './bold-add-agent.ts'

// 2.0.8 (7349f4c0): reusing a removed agent's name needs its own tick, and the button says so in words.
test('Add stays off, with one reason each, for every unmet need; nothing is added for met ones', () => {
  fc.assert(
    fc.property(
      fc.array(fc.string({ minLength: 1, maxLength: 20 }), { maxLength: 3 }),
      fc.boolean(),
      fc.boolean(),
      fc.boolean(),
      fc.boolean(),
      fc.constantFrom('local', 'docker', 'ssh'),
      fc.constantFrom('', '  ', 'box'),
      fc.constantFrom('', ' ', 'me'),
      fc.stringMatching(/^[a-z][a-z0-9]{1,8}$/u),
      (blockers, clone, cloneOk, reuseNeeded, reuseOk, backend, sshHost, sshUser, id) => {
        const reasons = addBlockReasons(
          blockers,
          { cloneFrom: clone ? 'builder' : undefined },
          cloneOk,
          { backend, sshHost, sshUser },
          { id, needed: reuseNeeded, confirmed: reuseOk },
        )
        const expected =
          blockers.length +
          (clone && !cloneOk ? 1 : 0) +
          (reuseNeeded && !reuseOk ? 1 : 0) +
          (backend === 'ssh' ? (sshHost.trim() ? 0 : 1) + (sshUser.trim() ? 0 : 1) : 0)
        expect(reasons).toHaveLength(expected)
        expect(reasons.includes(`Tick “Use the name ${id} again.”`)).toBe(reuseNeeded && !reuseOk)
      },
    ),
    { numRuns: 100 },
  )
})
