import { GOAL_LINE_MAX, GOAL_LINES_MAX, GOAL_TEXT_MAX, GoalOrdersSchema } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { emptyOrders } from '../../src/domain/goals/acts.ts'
import { readDraft, withDraft } from '../../src/domain/goals/draft.ts'
import { onTheList } from '../../src/domain/goals/orders.ts'

// "Draft it for me" (decision 240, LW-f): text of an agent, so it can only bring words.

const known = ['atlas', 'birch', 'cedar'].map((agentId) => ({ agentId, name: agentId, label: '' }))
const piece = fc.oneof(
  fc.string({ unit: 'binary' }),
  fc.constantFrom(
    '@birch',
    '@@birch',
    '@Cedar',
    '@atlas',
    '@nobody',
    '@@@',
    '/goal ',
    '\n',
    ' ',
    '`',
  ),
)
const words = fc.array(piece, { maxLength: 12 }).map((pieces) => pieces.join(''))
const before = {
  ...emptyOrders('Tidy it', 'atlas'),
  ...{ added: ['cedar'], end: { kind: 'rounds' as const, rounds: 2 } },
  doneWhen: [
    { id: 'mine', kind: 'command' as const, words: 'make test' },
    { id: 'blank', kind: 'see' as const, words: ' ' },
  ],
}
const listed = new Set(onTheList(before, known).agents.map(({ agentId }) => agentId))

test('whatever it says, the list, the end, the commands and all else stay the person’s', () => {
  const extra = fc.dictionary(
    fc.constantFrom('added', 'starts', 'end', 'state', 'askFirst', 'screens', 'stopEarly'),
    fc.anything(),
  )
  fc.assert(
    fc.property(words, fc.array(words, { maxLength: 30 }), extra, (goal, doneWhen, extra) => {
      const draft = readDraft(JSON.stringify({ ...extra, goal, doneWhen }), listed)
      if (!draft) return
      let n = 0
      const after = GoalOrdersSchema.parse(withDraft(before, draft, () => `new-${++n}`))
      const { text, doneWhen: lines } = after
      expect({ ...after, text: '', doneWhen: [] }).toEqual({ ...before, text: '', doneWhen: [] })
      expect(text.length).toBeLessThanOrEqual(GOAL_TEXT_MAX)
      expect(lines.length).toBeLessThanOrEqual(GOAL_LINES_MAX)
      expect(lines[0]).toEqual(before.doneWhen[0])
      for (const line of lines.slice(1)) {
        expect(line.kind).toBe('see')
        expect(line.words.trim()).not.toBe('')
        expect(line.words.length).toBeLessThanOrEqual(GOAL_LINE_MAX)
      }
      const list = onTheList(after, known)
      expect(list.agents.map(({ agentId }) => agentId).sort()).toEqual([...listed].sort())
      expect(list.unknown).toEqual([])
    }),
    { numRuns: 500 },
  )
})

test('anything else is no draft', () => {
  fc.assert(
    fc.property(fc.oneof(fc.string(), fc.json(), words), (raw) => {
      const draft = readDraft(raw, listed)
      if (draft) expect(JSON.parse(raw)).toHaveProperty('goal')
    }),
  )
  for (const raw of [
    '',
    'Sure! Here it is.',
    '[]',
    '{"goal":""}',
    '{"goal":1}',
    '{"goal":"x","doneWhen":[1]}',
  ])
    // prettier-ignore
    expect(readDraft(raw, listed), raw).toBeNull()
  expect(readDraft('```json\n{"goal":" Tidy ","doneWhen":["a","a"," "]}\n```', listed)).toEqual({
    ...{ text: 'Tidy', lines: ['a'] },
  })
})
