// EG.5: 2d2605a8 (3.14.2 review) an unlock by an unpaired caller is refused (no unlock is recorded for it).
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { PairingService } from '../src/auth/pairing.ts'
import { InMemorySessionStore } from '../src/auth/session-store.ts'

test('only a paired cookie can unlock; the unlock lasts its ttl from the last use and then ends', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 1000, max: 600_000 }),
      fc.integer({ min: 1, max: 100_000 }),
      fc.string({ maxLength: 30 }),
      (ttl, step, junk) => {
        let now = 1_000_000
        const pairing = new PairingService(new InMemorySessionStore(), () => now)
        const cookie = `score_session=${pairing.pair(pairing.createToken())}`
        for (const stranger of [undefined, '', junk, `score_session=${junk}`]) {
          expect(pairing.unlock(stranger, ttl)).toBeUndefined()
          expect(pairing.unlockedUntil(stranger)).toBeNull()
        }
        expect(pairing.unlockedUntil(cookie)).toBeNull()
        expect(pairing.unlock(cookie, ttl)).toBe(now + ttl)
        now += step
        expect(pairing.unlockedUntil(cookie)).toBe(step < ttl ? now - step + ttl : null)
      },
    ),
    { numRuns: 60 },
  )
})
