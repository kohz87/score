import type { AgentQuestion } from '@score/contract'
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { withQuestion } from './question-queries.ts'

// Fixed bug (28bbad85, 2.3.0 web review): a question that arrives is placed newest first (not blindly at the front)
// and the list stays at the server's 200; an update replaces in place.
const make = (id: string, minute: number): AgentQuestion => ({
  id,
  agentId: 'builder',
  runId: 'run-1',
  roomId: null,
  jobId: null,
  question: 'Which?',
  options: [],
  multiSelect: false,
  status: 'pending',
  answer: null,
  answeredBy: null,
  delivery: 'none',
  createdAt: new Date(Date.UTC(2026, 9, 25, 0, minute)).toISOString(),
  expiresAt: null,
  answeredAt: null,
})

const questions = fc
  .uniqueArray(fc.integer({ min: 0, max: 1000 }), { minLength: 0, maxLength: 30 })
  .map((ids) => ids.map((n) => make(`q${n}`, n)))

const newestFirst = (list: AgentQuestion[]) =>
  list.every(
    (item, at) =>
      at === 0 ||
      list[at - 1]!.createdAt > item.createdAt ||
      (list[at - 1]!.createdAt === item.createdAt && list[at - 1]!.id > item.id),
  )

describe('withQuestion', () => {
  test('a new question lands where its time puts it, whatever order arrives', () => {
    fc.assert(
      fc.property(questions, (all) => {
        const list = all.reduce<AgentQuestion[]>((acc, item) => withQuestion(acc, item), [])
        expect(list).toHaveLength(all.length)
        expect(newestFirst(list)).toBe(true)
      }),
      { numRuns: 80 },
    )
  })

  test('a known question is replaced in place: same order, same length', () => {
    fc.assert(
      fc.property(
        questions.filter((list) => list.length > 0),
        fc.nat(),
        (all, pick) => {
          const base = all.reduce<AgentQuestion[]>((acc, item) => withQuestion(acc, item), [])
          const target = base[pick % base.length]!
          const next = withQuestion(base, { ...target, status: 'answered' })
          expect(next.map((item) => item.id)).toEqual(base.map((item) => item.id))
          expect(next.find((item) => item.id === target.id)?.status).toBe('answered')
        },
      ),
      { numRuns: 60 },
    )
  })

  test('the list never grows past 200 and keeps the newest', () => {
    const full = Array.from({ length: 200 }, (_, n) => make(`q${n}`, n + 10)).reverse()
    const older = withQuestion(full, make('old', 1))
    expect(older).toHaveLength(200)
    expect(older.some((item) => item.id === 'old')).toBe(false)
    const newer = withQuestion(full, make('new', 999))
    expect(newer).toHaveLength(200)
    expect(newer[0]!.id).toBe('new')
  })
})
