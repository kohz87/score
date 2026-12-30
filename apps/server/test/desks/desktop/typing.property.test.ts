import fc from 'fast-check'
import { expect, test } from 'vitest'
import { createDesktop } from '../../../src/desks/desktop/desktop.ts'
import { createDriverLine } from '../../../src/desks/desktop/driver-line.ts'
import { DesktopError } from '../../../src/desks/desktop/types.ts'
import { TYPING, typingParts } from '../../../src/desks/desktop/typing.ts'
import { madeUpDriver } from './made-up-driver.ts'

const texts = fc
  .array(
    fc.oneof(
      fc.string({ maxLength: 700 }),
      fc.string({ unit: 'grapheme', maxLength: 90 }),
      fc.constantFrom('\n', '\t', '日本語'.repeat(30), 'ß', '👩‍👩‍👧', 'x'.repeat(1200)),
    ),
    { maxLength: 4 },
  )
  .map((some) => some.join('').replace(/\p{Cc}/gu, (one) => (one === '\t' ? one : '\n')))

test('LD-2: the parts are the text, none is long, and none cuts a character', () => {
  fc.assert(
    fc.property(texts, (text) => {
      const parts = typingParts(text)
      expect(parts.join('')).toBe(text)
      for (const part of parts) {
        expect(part.isWellFormed()).toBe(true)
        // Slow ones, which need a key of their own first, and quick ones are never in one part.
        const slow = /[^\t\n\x20-\x7e]/.test(part)
        if (slow) expect(part).not.toMatch(/[\t\n\x20-\x7e]/)
        expect([...part].length).toBeGreaterThan(0)
        expect([...part].length).toBeLessThanOrEqual(slow ? TYPING.slow : TYPING.quick)
      }
    }),
  )
})

test('LD-3: once a person waits or the turn is stopped no further part is typed, and the agent hears how far it came', async () => {
  await fc.assert(
    fc.asyncProperty(texts, fc.nat(12), fc.boolean(), async (text, after, byPerson) => {
      const stop = new AbortController()
      let person = false
      const halt = () => {
        if (byPerson) person = true
        else stop.abort()
      }
      let count = 0
      const driver = madeUpDriver([], () => {
        count += 1
        if (count === after) halt()
      })
      if (after === 0) halt()
      const desktop = createDesktop(createDriverLine(driver.socket))
      const step = { signal: stop.signal, personWaits: () => person }
      const said = await desktop.type(text, step).then(
        () => null,
        (error: unknown) => error as DesktopError,
      )
      const parts = typingParts(text)
      const typed = parts.slice(0, after).join('')
      expect(driver.asked.map(({ args }) => args.text)).toEqual(parts.slice(0, after))
      if (typed === text) expect(said).toBe(null)
      else {
        expect(said).toBeInstanceOf(DesktopError)
        expect(said!.why).toBe('stopped')
        expect(said!.message).toContain(`${[...typed].length} of ${[...text].length}`)
      }
      desktop.close()
    }),
    { numRuns: 60 },
  )
})

test('text that isn’t text is refused before a key is pressed', async () => {
  const driver = madeUpDriver()
  const desktop = createDesktop(createDriverLine(driver.socket))
  const step = { signal: new AbortController().signal, personWaits: () => false }
  const half = '👩'.slice(0, 1)
  for (const text of ['\x1b[2J', 'a\0b', half, 'x'.repeat(TYPING.most + 1)])
    await expect(desktop.type(text, step)).rejects.toMatchObject({ why: 'wrong' })
  expect(driver.asked).toEqual([])
  // Lines from Windows are lines.
  await desktop.type('a\r\nb', step)
  expect(driver.asked.map(({ args }) => args.text)).toEqual(['a\nb'])
  desktop.close()
})
