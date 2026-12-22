import type { CopyItem, HermesCopyPreview } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { digestOf, leadFree } from './move-fixtures.ts'
import {
  carriedOver,
  changesBetween,
  comesAlong,
  isTicked,
  itemsOf,
  keyOf,
  NO_CHOICES,
  requestOf,
  TICKED,
  type Choices,
} from './move-model.ts'

const model = { providerId: 'demo', model: 'small' }
const edited = (part: string, change: (items: CopyItem[]) => CopyItem[]): HermesCopyPreview => {
  const before = leadFree({ digest: digestOf('d') })
  return {
    ...before,
    parts: before.parts.map((one) =>
      one.part === part ? { ...one, items: change(one.items) } : one,
    ),
  }
}

test('at first notes, jobs and tasks are ticked, skills aren’t, and nothing that stays is', () => {
  expect(requestOf(leadFree(), NO_CHOICES, model, '')).toEqual({
    ...{ digest: digestOf('b'), to: 'score', model, keep: [] },
    ...{ notes: ['n1', 'n2'], skills: [], jobs: ['j1'], tasks: ['t1'] },
  })
  expect(comesAlong(leadFree(), NO_CHOICES)).toBe(
    'its role, persona and instructions, 2 notes, 1 repeating job (turned off) and 1 task',
  )
})

test('to Codex no model is sent, and a password only where one was typed', () => {
  const request = requestOf(leadFree({ to: 'codex' }), NO_CHOICES, model, 'secret')
  expect(request).toMatchObject({ to: 'codex', model: null, password: 'secret' })
})

test('ticks after another reading: the same items keep theirs, a changed one keeps only a "no"', () => {
  const before = leadFree()
  const choices: Choices = {
    ticks: new Map([
      [keyOf('notes', 'n2'), false],
      [keyOf('skills', 's1'), true],
      [keyOf('jobs', 'j1'), false],
    ]),
    keep: [],
  }
  const same = changesBetween(before, leadFree({ digest: digestOf('d') }))
  expect(same.marks.size + same.gone.length).toBe(0)
  expect(carriedOver(choices, before, same)).toEqual(choices)

  const after = edited('skills', (items) =>
    items.map((one) => (one.id === 's1' ? { ...one, text: 'Deletes.' } : one)),
  )
  const found = changesBetween(before, after)
  expect([...found.marks]).toEqual([[keyOf('skills', 's1'), 'changed']])
  const kept = carriedOver(choices, after, found)
  expect(requestOf(after, kept, model, '')).toMatchObject({ skills: [], notes: ['n1'], jobs: [] })

  const gone = edited('notes', (items) => items.filter(({ id }) => id !== 'n1'))
  expect(changesBetween(before, gone).gone).toEqual([
    { part: 'notes', label: 'The team writes down…' },
  ])
})

test('the next times of a job move on by themselves: no change, but another text or time of day is one', () => {
  const job = (change: (text: string) => string) =>
    changesBetween(
      leadFree(),
      edited('jobs', (items) =>
        items.map((one) => (one.id === 'j1' ? { ...one, text: change(one.text!) } : one)),
      ),
    ).marks.size
  expect(job((text) => text.replace('24 Dec 2026', '29 Dec 2026'))).toBe(0)
  expect(job((text) => text.replace('09:00', '10:00'))).toBe(1)
  expect(job((text) => text.replace('tracker', 'safe'))).toBe(1)
})

const result = fc.constantFrom('copied', 'changed', 'left')
const anyItems = fc.uniqueArray(
  fc.record({ id: fc.constantFrom('a', 'b', '__proto__', 'd'), result, text: fc.string() }),
  { selector: ({ id }) => id, maxLength: 4 },
)
const anyPreview = fc
  .record({ notes: anyItems, skills: anyItems, jobs: anyItems, tasks: anyItems })
  .map((found) => {
    const base = leadFree()
    return {
      ...base,
      parts: base.parts.map((one) => ({
        ...one,
        items: (found[one.part as keyof typeof found] ?? []).map((item) => ({
          ...{ ...item, label: item.id, bytes: item.text.length },
          why: item.result === 'copied' ? null : 'Because.',
        })),
      })),
    } satisfies HermesCopyPreview
  })
const anyTicks = fc
  .array(
    fc.tuple(fc.constantFrom(...TICKED), fc.constantFrom('a', 'b', '__proto__', 'd'), fc.boolean()),
  )
  .map((all): Choices => ({
    ticks: new Map(all.map(([part, id, on]) => [keyOf(part, id), on])),
    keep: [],
  }))

test('R7-6c: nothing that stays is asked for, and another reading ticks nothing that was turned down', () => {
  fc.assert(
    fc.property(anyPreview, anyPreview, anyTicks, (before, after, choices) => {
      const now = carriedOver(choices, after, changesBetween(before, after))
      const request = requestOf(after, now, model, '')
      for (const part of TICKED)
        for (const item of itemsOf(after, part)) {
          const asked = request[part].includes(item.id)
          if (item.result === 'left') expect(asked).toBe(false)
          if (choices.ticks.get(keyOf(part, item.id)) === false) expect(asked).toBe(false)
          expect(asked).toBe(isTicked(part, item, now))
          // A "yes" counts for what it was said to.
          const was = itemsOf(before, part).find(({ id }) => id === item.id)
          if (part === 'skills' && asked) expect(was?.text).toBe(item.text)
        }
    }),
    { numRuns: 200 },
  )
})
