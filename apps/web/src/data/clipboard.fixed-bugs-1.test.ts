import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { copyText } from './clipboard.ts'

afterEach(() => vi.unstubAllGlobals())

test('copyText falls back when navigator.clipboard is absent (property)', async () => {
  vi.stubGlobal('navigator', {})
  const exec = vi.fn(() => true)
  Object.defineProperty(document, 'execCommand', { value: exec, configurable: true })
  await fc.assert(
    fc.asyncProperty(fc.string({ maxLength: 200 }), async (text) => {
      expect(await copyText(text)).toBe(true)
      expect(exec).toHaveBeenCalledWith('copy')
      expect(document.querySelector('textarea')).toBeNull()
    }),
    { numRuns: 25 },
  )
})

test('copyText reports failure when the fallback is refused, so the UI can select the text (property)', async () => {
  vi.stubGlobal('navigator', {})
  Object.defineProperty(document, 'execCommand', { value: () => false, configurable: true })
  await fc.assert(
    fc.asyncProperty(fc.string({ maxLength: 200 }), async (text) => {
      expect(await copyText(text)).toBe(false)
      expect(document.querySelector('textarea')).toBeNull()
    }),
    { numRuns: 25 },
  )
})
