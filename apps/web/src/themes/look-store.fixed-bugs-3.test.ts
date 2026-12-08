import fc from 'fast-check'
import { beforeEach, expect, test, vi } from 'vitest'
import {
  applyResetGeneration,
  clearDeviceLook,
  lookStore,
  readDeviceOverride,
  writeDeviceOverride,
} from './look-store.ts'

beforeEach(() => {
  window.localStorage.clear()
  lookStore.reset()
})

const themeId = fc.stringMatching(/^[a-z][a-z0-9-]{0,11}$/)
const action = fc.oneof(
  themeId.map((id) => ({ kind: 'write' as const, id })),
  fc.constant({ kind: 'write' as const, id: null }),
  fc.constant({ kind: 'clear' as const, id: null }),
)

// G3 #9 (4c328b67): blocked browser storage must not stop a choice or a reset; the in-memory state decides.
test('with storage blocked, the device look is whatever the last choice or reset said', () => {
  const blocked = () => {
    throw new DOMException('blocked', 'SecurityError')
  }
  const spies = [
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked),
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked),
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(blocked),
  ]
  try {
    fc.assert(
      fc.property(fc.array(action, { minLength: 1, maxLength: 12 }), (steps) => {
        let expected: string | null
        for (const step of steps) {
          if (step.kind === 'write') {
            writeDeviceOverride(step.id)
            expected = step.id
          } else {
            clearDeviceLook()
            expected = 'score'
          }
          expect(lookStore.get().device).toBe(expected)
        }
      }),
      { numRuns: 40 },
    )
  } finally {
    spies.forEach((spy) => spy.mockRestore())
  }
})

// G3 #10 (e9dd9085): a host reset (new generation number) drops a device override that was chosen on an earlier visit.
test('a changed reset generation drops the device choice and remembers the new number', () => {
  fc.assert(
    fc.property(themeId, fc.nat(1000), fc.integer({ min: 1, max: 1000 }), (id, seen, step) => {
      window.localStorage.clear()
      lookStore.reset()
      applyResetGeneration(seen)
      writeDeviceOverride(null)
      lookStore.reset()
      window.localStorage.setItem('score.look.device', id)
      lookStore.reset()
      // A page that did not choose anything itself: a later number is a real host reset.
      applyResetGeneration(seen)
      expect(lookStore.get().device).toBe(id)
      applyResetGeneration(seen + step)
      expect(lookStore.get().device).toBeNull()
      expect(readDeviceOverride()).toBeNull()
      expect(lookStore.get().generation).toBe(seen + step)
      // The same number again changes nothing.
      writeDeviceOverride(id)
      applyResetGeneration(seen + step)
      expect(lookStore.get().device).toBe(id)
    }),
    { numRuns: 40 },
  )
})
