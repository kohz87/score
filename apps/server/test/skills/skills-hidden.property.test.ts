import fc from 'fast-check'
import { performance } from 'node:perf_hooks'
import { expect, test } from 'vitest'
import { hidesText, promptLine } from '../../src/visible-text.ts'
import { shapedKey } from '../helpers/made-up-keys.ts'
import { main, refusalOf, skillFiles } from './skills-helpers.ts'

// R4-6f and R4-6g: a skill holds nothing the person can't see, and no key in readable text.

const HIDDEN = [
  ...[
    '\u{E0041}',
    '\u{E0001}',
    '\u200B',
    '\u200C',
    '\u200D',
    '\u200E',
    '\u202E',
    '\u2066',
    '\u2060',
    '\uFEFF',
  ],
  ...[
    '\uFE0F',
    '\uFE01',
    '\u{E0100}',
    '\u3164',
    '\u115F',
    '\u00AD',
    '\uE000',
    '\u001B',
    '\u0007',
    '\u0085',
  ],
]
const words = fc.string({
  unit: fc.constantFrom('a', ' ', 'é', '1', '\n', '字', '.'),
  maxLength: 30,
})
const EMOJI = ['❤️', '👩‍💻', '👩🏽‍💻', '🏳️‍🌈', '1️⃣', '👨‍👩‍👧', '😀', '©️', '👁️‍🗨️']

// Fixed bug: they reached the model, and the page showed nothing.
test('a character nobody sees is refused wherever it stands, and the file is named', () => {
  fc.assert(
    fc.property(words, fc.constantFrom(...HIDDEN), words, (before, hidden, after) => {
      const text = `x${before}${hidden}${after}`
      expect(refusalOf(skillFiles('notes', text))).toBe(
        '“SKILL.md” has characters that can’t be seen. Remove them first.',
      )
      expect(refusalOf(skillFiles('notes', 'x', ['a.md', text]))).toMatch(/^“a\.md” has characters/)
      expect(refusalOf(skillFiles('notes', 'x', [`a${hidden}.md`, 'x']))).toMatch(/path/)
      expect(promptLine(`a${hidden}b`)).toMatch(/^a ?b$/)
    }),
    { numRuns: 200 },
  )
  // Written out in YAML, where the file itself shows it.
  const spelled = '---\nname: notes\ndescription: "Notes\\U000E0041"\n---\nx'
  expect(refusalOf([{ path: 'SKILL.md', text: spelled }])).toMatch(/^The description of this skill/)
})

test('text of any language, emoji and the mark at the start of a file are taken; two joiners in a row are not', () => {
  fc.assert(
    fc.property(fc.array(fc.oneof(words, fc.constantFrom(...EMOJI))), (parts) => {
      expect(hidesText(parts.join(''))).toBe(false)
    }),
    { numRuns: 200 },
  )
  expect(refusalOf(skillFiles('notes', EMOJI.join(' ')))).toBeNull()
  expect(refusalOf([{ path: 'SKILL.md', text: `\uFEFF${main('notes')}` }])).toBeNull()
  for (const text of ['❤\uFE0F\uFE0F', '👩\u200D\u200D💻', '1\uFE0F2', 'a\u200Db'])
    expect(hidesText(text), JSON.stringify(text)).toBe(true)
})

// Fixed bug: only what the model got was without the key; the table, its backups and the page had it.
test('a key anywhere in a skill is refused, and the refusal doesn’t repeat it', () => {
  fc.assert(
    fc.property(shapedKey, fc.constantFrom('body', 'file', 'description', 'path'), (key, where) => {
      const files =
        where === 'body'
          ? skillFiles('notes', `Use ${key} there.`)
          : where === 'file'
            ? skillFiles('notes', 'x', ['a.md', `key: ${key}`])
            : where === 'description'
              ? [{ path: 'SKILL.md', text: main('notes', `Use ${key}`) }]
              : skillFiles('notes', 'x', [`${key.replace(/[^\w-]/g, '')}.md`, 'x'])
      const why = refusalOf(files)
      if (where === 'path' && why === null) return // a key of several lines is none on one
      expect(why).toMatch(/looks like a key or password/)
      if (where === 'file') expect(why).toMatch(/^“a\.md”/)
      expect(why).not.toContain(key)
    }),
    { numRuns: 100 },
  )
})

test('1 MB is looked through quickly', () => {
  const text = `${'❤️ 1 word '.repeat(6)}\n`.repeat(2800)
  const files = skillFiles('notes', 'x', ['a', text], ['b', text], ['c', text], ['d', text])
  const from = performance.now()
  expect(refusalOf(files)).toBeNull()
  const ms = performance.now() - from
  console.info(
    `${files.reduce((sum, file) => sum + Buffer.byteLength(file.text), 0)} bytes: ${ms.toFixed(0)} ms`,
  )
  expect(ms).toBeLessThan(2000)
})
