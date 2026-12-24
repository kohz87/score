import fc from 'fast-check'
import { KNOWLEDGE_TAG_MAX, knowledgeTag, tagsOfFrontmatter } from '@score/contract'
import { expect, test } from 'vitest'
import { HttpError } from '../../src/errors.ts'
import { changeTags } from '../../src/knowledge/note-tags.ts'
import { parseNote } from '../../src/knowledge/note.ts'

// RT.U2-12: what a tag is, and that changing the tags of a note changes nothing else in it.

const RUNS = { numRuns: 1500 }
const letters = fc.constantFrom(...'aBzß東あéİıŒ09_-/ #.,:\'"[]{}&*!|>%@`\\\n\t')
const words = fc.string({ unit: fc.oneof(letters, fc.string({ maxLength: 1 })), maxLength: 20 })
const tag = words.map(knowledgeTag).filter((made) => made !== null)

test('a tag has one form: the form of a form is itself, and it has no space, capital or sign', () => {
  fc.assert(
    fc.property(words, (typed) => {
      const made = knowledgeTag(typed)
      if (made === null) return
      expect(knowledgeTag(made)).toBe(made)
      expect(knowledgeTag(`#${made}`)).toBe(made)
      expect(made).toMatch(/^[\p{L}\p{N}_][\p{L}\p{M}\p{N}_/-]*$/u)
      expect(made).toBe(made.toLowerCase().normalize('NFC'))
      expect([...made].length).toBeLessThanOrEqual(KNOWLEDGE_TAG_MAX)
    }),
    RUNS,
  )
  expect(['Meeting Notes', '#Überblick', '設計', 'a//b/', '東京 2024'].map(knowledgeTag)).toEqual([
    'meeting-notes',
    'überblick',
    '設計',
    'a/b',
    '東京-2024',
  ])
  expect(['', ' ', '#', '---', '_', 'x'.repeat(65)].map(knowledgeTag)).toEqual(
    Array.from({ length: 6 }, () => null),
  )
})

/** Frontmatter as people and programs write it, with the tags in every form there is. */
const other = fc.constantFrom(
  'title: "A: b" # why',
  'aliases: [x, y]',
  'created: 2024-05-01',
  'nested:\n  tags: [inner]\n  deep:\n    - 1\n    - two',
  '# a line somebody left',
  'text: |\n  tags: no\n  second',
  "'quoted key': 'it''s'",
  'aliases:\n- one\n- two',
  'empty:',
  '',
)
const value = fc.oneof(
  tag,
  fc.constantFrom('2024', 'true', '"Two Words"', "'#old'", 'null', '2024-05-01', '~', '1.5'),
)
const quoted = value.map((one) => (/^[\p{L}\p{N}]+$/u.test(one) ? one : JSON.stringify(one)))
const tagLines = fc.oneof(
  fc.array(quoted, { maxLength: 4 }).map((all) => `tags: [${all.join(', ')}]`),
  fc
    .array(quoted, { minLength: 1, maxLength: 4 })
    .map((all) => `tags:\n${all.map((one) => `  - ${one}`).join('\n')}`),
  fc
    .array(quoted, { minLength: 1, maxLength: 4 })
    .map((all) => `tags:\n${all.map((one) => `- ${one} # note`).join('\n')}`),
  fc
    .array(quoted, { minLength: 1, maxLength: 3 })
    .map((all) => `tags: [\n  ${all.join(',\n  ')}\n]`),
  fc
    .array(fc.constantFrom('a', 'b/c', 'Alt', '設計'), { minLength: 1, maxLength: 3 })
    .map((all) => `tags: ${all.join(', ')}`),
  fc.constantFrom(
    'tags:',
    'tags: ""',
    'tags: one # why',
    "'tags': [a]",
    'tags: "a, b"',
    'tags: >\n  a b',
  ),
)
const noteText = fc
  .record({
    // Each key once: twice is no YAML, and refused.
    others: fc.uniqueArray(other, { maxLength: 5, selector: (lines) => lines.split(':')[0] }),
    at: fc.nat(5),
    tags: fc.option(tagLines),
    body: fc.constantFrom('', '# T\n\ntext\n', '\n---\ntags: [x]\n---\n', 'tags: body'),
    newline: fc.constantFrom('\n', '\r\n'),
    mark: fc.constantFrom('', '\uFEFF'),
    block: fc.boolean(),
  })
  .map(({ others, at, tags, body, newline, mark, block }) => {
    const lines = [...others.slice(0, at), ...(tags === null ? [] : [tags]), ...others.slice(at)]
    const top = block ? `---\n${lines.map((line) => `${line}\n`).join('')}---\n` : ''
    return mark + (top + body).replace(/\n/g, newline)
  })

test('adding and removing tags gives exactly those tags, and keeps every other key and the text', () => {
  let changed = 0
  let refused = 0
  fc.assert(
    fc.property(
      noteText,
      fc.array(tag, { maxLength: 3 }),
      fc.array(tag, { maxLength: 2 }),
      fc.nat(),
      (raw, add, others, pick) => {
        const before = parseNote(raw)
        const had = tagsOfFrontmatter(before.frontmatter)
        const remove = [...others, ...(had.length > 0 ? [had[pick % had.length]!] : [])]
        let next: string
        try {
          next = changeTags(raw, { add, remove })
        } catch (error) {
          // A refusal is allowed where the block can't be changed safely; nothing was written then.
          expect(error).toBeInstanceOf(HttpError)
          refused += 1
          return
        }
        changed += 1
        const after = parseNote(next)
        const stay = had.filter((one) => !remove.includes(one))
        expect(tagsOfFrontmatter(after.frontmatter)).toEqual([...new Set([...stay, ...add])])
        // The mark at the start of the file stays there, before the new block.
        const text = (one: string) => one.replace(/^\uFEFF/, '')
        expect(text(after.body)).toBe(text(before.body))
        expect(next.startsWith('\uFEFF')).toBe(raw.startsWith('\uFEFF'))
        const rest = (note: typeof after) =>
          Object.entries(note.frontmatter).filter(([key]) => key !== 'tags')
        expect(rest(after)).toEqual(rest(before))
        // Lines that are about something else are the same characters, in the same order.
        const about = (all: string) =>
          text(all)
            .split(/(?<=\n)/)
            .filter((line) => /^(?:title|created|nested|aliases|text|empty|#)/.test(line))
        expect(about(next)).toEqual(about(raw))
        // Added and taken away again: the same tags as at the start.
        const fresh = add.filter((one) => !stay.includes(one))
        expect(
          tagsOfFrontmatter(parseNote(changeTags(next, { add: [], remove: fresh })).frontmatter),
        ).toEqual(stay)
      },
    ),
    { numRuns: 4000 },
  )
  expect(refused / (changed + refused)).toBeLessThan(0.1)
})

test('a note keeps its style: a list stays a list, one text becomes a list, a comment stays', () => {
  const add = (raw: string) => changeTags(raw, { add: ['neu'], remove: ['b'] })
  expect(add('---\ntags:\n  - a # first\n  - b\nx: 1\n---\nT')).toBe(
    '---\ntags:\n  - a # first\n  - neu\nx: 1\n---\nT',
  )
  expect(add('---\nx: 1\ntags: [a, b] # why\n---\nT')).toBe(
    '---\nx: 1\ntags: [a, neu] # why\n---\nT',
  )
  expect(add('---\ntags: a, b\n---\nT')).toBe('---\ntags: [a, neu]\n---\nT')
  expect(add('T')).toBe('---\ntags:\n  - neu\n---\nT')
  expect(changeTags('---\nx: 1\n---\nT', { add: ['2024', 'yes'], remove: [] })).toBe(
    '---\nx: 1\ntags:\n  - "2024"\n  - "yes"\n---\nT',
  )
})

test('a block that Score can’t read is refused, never hidden under a second one', () => {
  expect(() => changeTags('---\na: [\n---\nT', { add: ['x'], remove: [] })).toThrow(
    /can’t change the tags/,
  )
})
