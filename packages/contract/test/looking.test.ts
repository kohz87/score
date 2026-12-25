import { expect, test } from 'vitest'
import { BriefPartSchema, nothingWords } from '../src/index.ts'

// U5-1ao: "nothing" is said only of the lists that were read. All sixteen cases.
const SAYS = {
  waits: /waits for you/,
  failed: /went wrong/,
  done: /is done/,
  today: /is due today/,
}

test('U5-1ao: every set of lists that couldn’t be read leaves out just their words', () => {
  const parts = BriefPartSchema.options
  for (let set = 0; set < 2 ** parts.length; set += 1) {
    const unread = parts.filter((_, bit) => set & (1 << bit))
    const said = nothingWords(unread)
    if (unread.length === parts.length) {
      expect(said).toBeNull()
      continue
    }
    expect(said).toMatch(/^Nothing .*[^.]\.$/)
    for (const part of parts) expect(SAYS[part].test(said!)).toBe(!unread.includes(part))
  }
})
