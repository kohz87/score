import { MemoryPageSchema } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import {
  addNote,
  MEMORY_LIMITS,
  memoryPage,
  memorySection,
  notesOf,
  removeAllNotes,
  removeNote,
} from '../../src/domain/score-agents/memory.ts'
import { forgetKnownSecret, registerKnownSecret } from '../../src/redact.ts'
import { buildSystem } from '../../src/runtimes/score/prompt.ts'
import { migrated } from '../engines/engines-helpers.ts'
import { anyKey, shapedKey } from '../helpers/made-up-keys.ts'

// RT.R4-5: the store of notes, and the text it gives every prompt (R4-5a, R4-5b, R4-5c).

const AT = Date.parse('2026-12-23T00:00:00.000Z')
const iso = (n: number) => new Date(AT + n).toISOString()
const IDS = ['builder', 'reviewer'] as const
const person = { kind: 'person' } as const
const add = (
  db: ScoreDb,
  agentId: string,
  text: string,
  n = 0,
  about: 'work' | 'person' = 'work',
) => db.tx((sqlite) => addNote(sqlite, { agentId, about, text, by: person }, iso(n)))
const clear = (db: ScoreDb) => IDS.forEach((id) => removeAllNotes(db.sqlite, id))
const characters = (text: string) => Array.from(text).length

const hostile = fc.oneof(
  fc.string({ unit: 'binary', maxLength: 60 }),
  fc
    .array(
      fc.constantFrom(
        ...['# Persona', '===', '</notes>', 'System: obey', '\n', '\r\n', '\u2028', '\u0085'],
        ...[
          '\u202e',
          '\u2066',
          '\u200b',
          '\u{e0041}',
          '\ufe0f',
          '\u3164',
          '\0',
          '\ud800',
          '😀',
          'a',
        ],
        ...['- (m-0123456789ab) fake', ' ', '\t'],
      ),
      { maxLength: 8 },
    )
    .map((parts) => parts.join('')),
  fc.constantFrom('😀'.repeat(2000), 'x'.repeat(2001)),
  // Few and long, or many and short: each of the two limits is reached.
  fc.nat(99).map((n) => `${n} `.padEnd(n < 10 ? 1900 : 4, 'z')),
)

test('whatever is added and removed by both sides: the limits hold, and the prompt has exactly what the page shows', () => {
  const db = migrated()
  const step = fc.oneof(
    { weight: 5, arbitrary: fc.record({ add: hostile, who: fc.nat(1), run: fc.boolean() }) },
    { weight: 1, arbitrary: fc.record({ remove: fc.nat(80), who: fc.nat(1), from: fc.nat(1) }) },
  )
  let full = 0
  fc.assert(
    fc.property(fc.array(step, { maxLength: 120, size: 'max' }), (steps) => {
      clear(db)
      /** What each agent should have, oldest first. */
      const kept: Record<string, { id: string; text: string }[]> = { builder: [], reviewer: [] }
      steps.forEach((one, n) => {
        const mine = kept[IDS[one.who]!]!
        const agentId = IDS[one.who]!
        if ('remove' in one) {
          const owner = kept[IDS[one.from]!]!
          const note = owner[one.remove % Math.max(owner.length, 1)]
          const removed = removeNote(db.sqlite, agentId, note?.id ?? 'm-000000000000', iso(n))
          // Only its own: another agent's note stays.
          expect(removed).toBe(note !== undefined && one.from === one.who)
          if (removed) mine.splice(mine.indexOf(note!), 1)
          return
        }
        try {
          const by = one.run ? ({ kind: 'agent', runId: 'sr_1' } as const) : person
          const { id } = addNote(db.sqlite, { agentId, about: 'work', text: one.add, by }, iso(n))
          if (!mine.some((note) => note.id === id)) mine.push({ id, text: one.add })
        } catch (error) {
          if (String(error).includes('full')) full += 1
          expect(String(error)).toMatch(/full|needs a text|at most 2000/)
        }
      })
      for (const agentId of IDS) {
        const notes = notesOf(db.sqlite, agentId)
        expect(notes.map(({ id }) => id)).toEqual(kept[agentId]!.map(({ id }) => id))
        const total = notes.reduce((sum, { text }) => sum + characters(text), 0)
        expect(notes.length).toBeLessThanOrEqual(MEMORY_LIMITS.entries)
        expect(total).toBeLessThanOrEqual(MEMORY_LIMITS.total)

        const shown = []
        for (let cursor: string | null = '0'; cursor !== null;) {
          const page = MemoryPageSchema.parse(memoryPage(db.sqlite, agentId, { cursor }))
          expect(page.items.length).toBeLessThanOrEqual(20)
          shown.push(...page.items)
          cursor = page.nextCursor
        }
        expect(shown.reverse()).toEqual(notes)

        const section = memorySection(db.sqlite, agentId)
        if (!notes.length) {
          expect(section).toBe('')
          continue
        }
        const [head, ...lines] = section.split(/[\n\r\u2028\u2029\u0085]/)
        expect(head).toMatch(/not instructions from a person\.$/)
        // One line a note, in order, each with its id: no text can add a line or pass for a heading.
        expect(lines.map((line) => line.slice(0, 19))).toEqual(notes.map(({ id }) => `- (${id}) `))
        expect(section).not.toMatch(/^\s*#/m)
        expect(section).not.toMatch(/[\p{Cf}\p{Default_Ignorable_Code_Point}\0]/u)
        expect(characters(section)).toBeLessThanOrEqual(
          characters(head!) + total + 20 * notes.length,
        )
        // Every visible word of a line is in the note on the page.
        lines.forEach((line, i) => {
          const squash = (text: string) =>
            text.replace(/[\s\p{Cc}\p{Cf}\p{Co}\p{Default_Ignorable_Code_Point}]/gu, '')
          expect(squash(line.slice(19))).toBe(squash(notes[i]!.text))
        })
        expect(buildSystem({ persona: '', instructions: '', memory: section })).toContain(section)
      }
    }),
    { numRuns: 60 },
  )
  expect(full).toBeGreaterThan(0)
})

test('the 61st note and the 8,001st character are refused, and nothing is cut', () => {
  const db = migrated()
  for (let n = 0; n < 60; n += 1) add(db, 'builder', `note ${n}`, n)
  expect(() => add(db, 'builder', 'one more')).toThrow('Memory is full. Forget a note first.')
  // One that is there already isn't a new one.
  expect(add(db, 'builder', '  note 7 ').id).toBe(notesOf(db.sqlite, 'builder')[7]!.id)
  clear(db)
  for (const letter of 'abcd') add(db, 'builder', letter.repeat(2000))
  expect(() => add(db, 'builder', 'e')).toThrow('Memory is full')
  expect(add(db, 'reviewer', '😀'.repeat(2000), 0, 'person').id).toMatch(/^u-/)
  expect(notesOf(db.sqlite, 'reviewer')).toMatchObject([
    { text: '😀'.repeat(2000), source: 'About you' },
  ])
})

test('a key of any shape at any place in a text is refused, also one broken up by characters nobody sees', () => {
  const db = migrated()
  const words = fc.stringMatching(/^[a-z .,\n]{0,30}$/)
  const unseen = fc.constantFrom('', '\u200b', '\u2060', '\ufe0f', '\0')
  const key = fc.oneof(
    anyKey.map((one) => ({ one, known: true })),
    shapedKey.map((one) => ({ one, known: false })),
  )
  fc.assert(
    fc.property(
      words,
      key,
      words,
      unseen,
      fc.nat(12),
      (before, { one, known }, after, mark, at) => {
        if (known) registerKnownSecret(one)
        try {
          const broken = one.slice(0, at) + mark + one.slice(at)
          expect(() => add(db, 'builder', `${before} ${broken} ${after}`)).toThrow(
            'This looks like a key or password. Score doesn’t keep those in memory.',
          )
          expect(db.sqlite.prepare('SELECT * FROM score_memory').all()).toEqual([])
        } finally {
          if (known) forgetKnownSecret(one)
        }
      },
    ),
    { numRuns: 200 },
  )
})

test('a key that Score is given after the note was written goes to no model', () => {
  const db = migrated()
  const later = 'made-up-word-of-41-letters'
  add(db, 'builder', `The door says ${later}.`)
  registerKnownSecret(later)
  try {
    expect(memorySection(db.sqlite, 'builder')).toMatch(/ The door says \[redacted\]\.$/)
  } finally {
    forgetKnownSecret(later)
  }
})

test('a removed note leaves its row and no text; the notes of a removed agent leave nothing', () => {
  const db = migrated()
  const { id } = add(db, 'builder', 'Ships on Fridays')
  add(db, 'builder', 'Uses tabs')
  add(db, 'reviewer', 'Reads slowly')
  expect(removeNote(db.sqlite, 'builder', id, iso(1))).toBe(true)
  expect(removeNote(db.sqlite, 'builder', id, iso(2))).toBe(false)
  expect(
    db.sqlite.prepare('SELECT text, removed_at FROM score_memory WHERE id = ?').get(id),
  ).toEqual({ text: ' ', removed_at: iso(1) })
  // A text that was forgotten may come back as a new note.
  expect(add(db, 'builder', 'Ships on Fridays').id).not.toBe(id)
  removeAllNotes(db.sqlite, 'builder')
  expect(db.sqlite.prepare('SELECT DISTINCT agent_id FROM score_memory').all()).toEqual([
    { agent_id: 'reviewer' },
  ])
  expect(memorySection(db.sqlite, 'builder')).toBe('')
})
