import fc from 'fast-check'
import { expect, test } from 'vitest'
import { parseNote } from '../../src/knowledge/note.ts'

// R4-6e: reading a note's top takes bounded time and memory, however its YAML repeats itself.

const block = (lines: string[]) => `---\n${lines.join('\n')}\n---\n`
const plain = (raw: string) => ({ frontmatter: {}, body: raw, prefix: '' })
/** Reads the note, and says how long that took at most a generous second. */
function timed(raw: string) {
  const from = performance.now()
  const parsed = parseNote(raw)
  expect(performance.now() - from).toBeLessThan(1_000)
  return parsed
}

test('names inside names that write out to billions are read as plain text', () => {
  // Nine levels of nine: 9^9 values from under a kilobyte.
  const lines = ['a0: &a0 [x, x, x, x, x, x, x, x, x]']
  for (let level = 1; level < 9; level++)
    lines.push(
      `a${level}: &a${level} [${Array(9)
        .fill(`*a${level - 1}`)
        .join(', ')}]`,
    )
  const raw = `${block(lines)}Body`
  expect(timed(raw)).toEqual(plain(raw))
})

test('one long text repeated through names is counted by its length', () => {
  const lines = [`t: &t ${'x'.repeat(100_000)}`, `u: &u [${Array(20).fill('*t').join(', ')}]`]
  lines.push(`v: [${Array(20).fill('*u').join(', ')}]`)
  const raw = block(lines)
  expect(timed(raw)).toEqual(plain(raw))
})

test('keys merged again and again are refused before they are read', () => {
  const keys = Array.from({ length: 20_000 }, (_, i) => `k${i}: 1`).join(', ')
  const lines = [`a: &a {${keys}}`, `l: &l [${Array(3_000).fill('*a').join(', ')}]`]
  for (let i = 0; i < 1_000; i++) lines.push(`m${i}: {<<: *l}`)
  const raw = block(lines)
  expect(timed(raw)).toEqual(plain(raw))
})

test('a name that holds itself is plain text', () => {
  const raw = block(['a: &a [*a]'])
  expect(timed(raw)).toEqual(plain(raw))
})

test('names a person would use still work, and a large top without names too', () => {
  expect(parseNote(`${block(['a: &a {x: 1}', 'b: {<<: *a, y: 2}', 'c: *a'])}Body`)).toMatchObject({
    frontmatter: { a: { x: 1 }, b: { x: 1, y: 2 }, c: { x: 1 } },
    body: 'Body',
  })
  const tags = Array.from({ length: 50_000 }, (_, i) => `t${i}`)
  expect(timed(block([`tags: [${tags.join(', ')}]`])).frontmatter).toEqual({ tags })
  const text = 'R&D *very* much '.repeat(200).trim()
  expect(timed(block([`text: "${text}"`])).frontmatter).toEqual({ text })
})

test('R4-6e: any tower of names is read whole or not at all, in bounded time', () => {
  fc.assert(
    fc.property(
      fc.array(fc.tuple(fc.integer({ min: 1, max: 12 }), fc.constantFrom('list', 'merge')), {
        minLength: 1,
        maxLength: 14,
      }),
      (levels) => {
        const lines = ['a0: &a0 {x: 1}']
        levels.forEach(([wide, how], i) => {
          const names = `[${Array(wide).fill(`*a${i}`).join(', ')}]`
          lines.push(`a${i + 1}: &a${i + 1} {${how === 'merge' ? '<<' : `n${i}`}: ${names}}`)
        })
        const raw = block(lines)
        const { frontmatter, prefix } = timed(raw)
        expect(Object.keys(frontmatter)).toHaveLength(prefix === '' ? 0 : lines.length)
      },
    ),
    { numRuns: 60 },
  )
})
