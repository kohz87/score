import { WORK_STEPS_MOST } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { countsOf } from '../../src/domain/work-status/lists.ts'
import {
  StepList,
  type Before,
  type Said,
  type Step,
} from '../../src/domain/work-status/step-list.ts'

// Decision 260: whatever the program does to its list, only what it said is done is done.

const time = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 1_000).toISOString()
const words = fc.constantFrom('Read', 'Write', 'Test', 'Tidy', 'Ship', 'Look')
const state = fc.constantFrom('to_do' as const, 'doing' as const, 'done' as const)
const id = fc.constantFrom('1', '2', '3', '4', '5')
type Act =
  | { act: 'whole'; said: Said[]; marked: boolean }
  | { act: 'made'; id: string; text: string }
  | { act: 'moved'; id: string; to: Step['state'] | 'gone' | null; text: string | null }
const saidArb = fc.array(fc.record({ text: words, state }), { maxLength: 8 })
const unmarkedArb = fc.array(
  fc.record({ text: words, state: fc.constantFrom('to_do' as const, 'done' as const) }),
  { maxLength: 8 },
)
const actArb: fc.Arbitrary<Act> = fc.oneof(
  saidArb.map((said) => ({ act: 'whole' as const, said, marked: true })),
  unmarkedArb.map((said) => ({ act: 'whole' as const, said, marked: false })),
  fc.record({ act: fc.constant('made' as const), id, text: words }),
  fc.record({
    ...{ act: fc.constant('moved' as const), id, text: fc.option(words) },
    to: fc.option(fc.oneof(state, fc.constant('gone' as const))),
  }),
)
const play = (list: StepList, one: Act, at: string) =>
  one.act === 'whole'
    ? list.whole(one.said, one.marked, at)
    : one.act === 'made'
      ? list.made(one.id, one.text, at)
      : list.moved(one.id, one.to, one.text, at)

test('any records, turns and rounds: done is only what the agent said is done, and the counts are those of the rows', () => {
  fc.assert(
    fc.property(
      fc.array(fc.record({ acts: fc.array(actArb, { maxLength: 12 }), nextRound: fc.boolean() }), {
        ...{ minLength: 1, maxLength: 4 },
      }),
      (turns) => {
        let before: Before | null = null
        let n = 0
        const told = new Set<string>()
        const toldIds = new Set<string>()
        for (const { acts, nextRound } of turns) {
          const list: StepList = new StepList(before && { ...before, otherRound: nextRound })
          for (const one of acts) {
            if (one.act === 'whole')
              for (const said of one.said) if (said.state === 'done') told.add(said.text)
            if (one.act === 'moved' && one.to === 'done') toldIds.add(one.id)
            const was = JSON.stringify(list.value())
            // Other words for what was done.
            if (one.act === 'moved' && one.text !== null) told.add(one.text)
            const changed = play(list, one, time(++n))
            const now = list.value()
            if (!changed) expect(JSON.stringify(now)).toBe(was)
            for (const step of now.steps) {
              expect(step.state === 'done').toBe(step.doneAt !== null)
              if (step.state === 'done') expect(told.has(step.text) || toldIds.has(step.id)).toBe(true) // prettier-ignore
              if (step.state === 'doing') expect(step.startedAt).not.toBeNull()
            }
            expect(new Set(now.steps.map((step) => step.id)).size).toBe(now.steps.length)
            const done = now.steps.filter((step) => step.state === 'done').length
            expect(countsOf(now)).toEqual({ done, total: now.steps.length })
          }
          // What a turn leaves is what the next one begins with, read from the database.
          if (list.value().steps.length > 0) before = { steps: JSON.parse(JSON.stringify(list.value().steps)) as Step[], otherRound: false } // prettier-ignore
        }
      },
    ),
  )
})

test('a list that is written whole shows exactly that, however often it is written anew', () => {
  fc.assert(
    fc.property(
      fc.array(
        saidArb.filter((said) => said.some((one) => one.state !== 'done')),
        { minLength: 1 },
      ),
      (lists) => {
        // prettier-ignore
        const list = new StepList()
        lists.forEach((said, n) => {
          list.whole(said, true, time(n))
          expect(list.value().steps.map(({ text, state: is }) => ({ text, state: is }))).toEqual(
            said,
          )
        })
      },
    ),
  )
})

test('step by step, each stands as the program said last', () => {
  const one = actArb.filter((act) => act.act !== 'whole')
  fc.assert(
    fc.property(fc.array(one, { maxLength: 30 }), (acts) => {
      const list = new StepList()
      const model = new Map<string, Said>()
      acts.forEach((act, n) => {
        play(list, act, time(n))
        const known = model.get(act.id)
        if (act.act === 'made') {
          if (known?.text !== act.text) model.set(act.id, { text: act.text, state: 'to_do' })
        } else if (act.to === 'gone') model.delete(act.id)
        else if (known) model.set(act.id, { text: act.text ?? known.text, state: act.to ?? known.state }) // prettier-ignore
      })
      const shown = list
        .value()
        .steps.map(({ id: is, text, state: now }) => [is, { text, state: now }])
      expect(shown).toEqual([...model])
    }),
  )
})

const said = (text: string, is: Step['state'] = 'to_do'): Said => ({ text, state: is })

test('the time of a step stays through every rewrite, also when others come before it', () => {
  const list = new StepList()
  list.whole([said('Read', 'doing'), said('Write')], true, time(1))
  list.whole([said('Read', 'done'), said('Write', 'doing')], true, time(2))
  expect(list.value().changedAt).toBeNull()
  list.whole([said('Look', 'done'), said('Read', 'done'), said('Write', 'doing')], true, time(3))
  expect(list.value().steps).toMatchObject([
    { text: 'Look', startedAt: null, doneAt: time(3) },
    { text: 'Read', startedAt: time(1), doneAt: time(2) },
    { text: 'Write', startedAt: time(2), doneAt: null },
  ])
  expect(list.value().changedAt).toBe(time(3))
  // Opened again: it isn't done any more.
  list.whole([said('Read', 'doing'), said('Write')], true, time(4))
  expect(list.value().steps[0]).toMatchObject({ state: 'doing', startedAt: time(4), doneAt: null })
})

test('without a mark the first open step is the current one', () => {
  const list = new StepList()
  list.whole([said('Read'), said('Write')], false, time(1))
  expect(list.value().steps.map((step) => step.state)).toEqual(['doing', 'to_do'])
  list.whole([said('Read', 'done'), said('Write')], false, time(2))
  expect(list.value().steps).toMatchObject([{ state: 'done' }, { state: 'doing', startedAt: time(2) }]) // prettier-ignore
})

test('a finished list stays when the program takes it away, and goes when the next one comes', () => {
  const list = new StepList()
  list.whole([said('Read', 'done')], true, time(1))
  expect(list.whole([], true, time(2))).toBe(false)
  expect(list.value().steps).toHaveLength(1)
  list.whole([said('Write')], true, time(3))
  expect(list.value()).toMatchObject({ steps: [{ text: 'Write' }], changedAt: null })
  // One that wasn't finished is given up.
  expect(list.whole([], true, time(4))).toBe(true)
  expect(list.value().steps).toEqual([])
})

test('the next turn goes on with the list by the numbers of its steps; the next round only with what was open', () => {
  const first = new StepList()
  for (const [n, text] of ['Read', 'Write', 'Test'].entries()) first.made(String(n + 1), text, time(n)) // prettier-ignore
  first.moved('1', 'done', null, time(4))
  first.moved('2', 'doing', null, time(5))
  const { steps } = first.value()
  const next = new StepList({ steps, otherRound: false })
  expect(next.value().steps).toEqual([])
  next.moved('2', 'done', null, time(6))
  expect(next.value().steps.map((step) => step.state)).toEqual(['done', 'done', 'to_do'])
  const round = new StepList({ steps, otherRound: true })
  round.moved('2', 'done', null, time(6))
  expect(round.value().steps.map((step) => step.id)).toEqual(['2', '3'])
  // The same number again: the program knows nothing of the old list.
  const anew = new StepList({ steps, otherRound: false })
  anew.made('1', 'Something else', time(7))
  expect(anew.value().steps).toMatchObject([{ id: '1', text: 'Something else', state: 'to_do' }])
  // One more on the list that is still open.
  const more = new StepList({ steps, otherRound: false })
  more.made('4', 'Ship', time(7))
  expect(more.value().steps.map((step) => step.id)).toEqual(['1', '2', '3', '4'])
  // All of it was done: this is the next list.
  const done = steps.map((step) => ({ ...step, state: 'done' as const, doneAt: time(5) }))
  const after = new StepList({ steps: done, otherRound: false })
  after.made('4', 'Ship', time(7))
  expect(after.value().steps.map((step) => step.id)).toEqual(['4'])
})

test('in a new round a list written whole goes on naming what was done before: that isn’t counted again', () => {
  const steps = [
    { id: 's1', text: 'Read', state: 'done' as const, startedAt: null, doneAt: time(1) },
  ]
  const round = new StepList({ steps, otherRound: true })
  expect(round.whole([said('Read', 'done')], true, time(2))).toBe(false)
  round.whole([said('Read', 'done'), said('Write', 'doing')], true, time(2))
  expect(round.value().steps.map((step) => step.text)).toEqual(['Write'])
  // Opened again and done once more, it belongs to this round.
  round.whole([said('Read', 'doing'), said('Write')], true, time(3))
  round.whole([said('Read', 'done'), said('Write')], true, time(4))
  expect(round.value().steps[0]).toMatchObject({ text: 'Read', doneAt: time(4) })
})

test('of a very long list the oldest done go first, and all of it stays counted', () => {
  const long = Array.from({ length: WORK_STEPS_MOST + 40 }, (_, n) => said(`Step ${n}`, n < 30 ? 'done' : 'to_do')) // prettier-ignore
  const list = new StepList()
  list.whole(long, true, time(1))
  const { steps, leftDone, leftOpen } = list.value()
  expect([steps.length, leftDone, leftOpen]).toEqual([WORK_STEPS_MOST, 30, 10])
  expect(countsOf(list.value())).toEqual({ done: 30, total: WORK_STEPS_MOST + 40 })
  const one = new StepList()
  for (let n = 0; n < WORK_STEPS_MOST + 5; n++) one.made(String(n), `Step ${n}`, time(n))
  expect(countsOf(one.value())).toEqual({ done: 0, total: WORK_STEPS_MOST + 5 })
})
