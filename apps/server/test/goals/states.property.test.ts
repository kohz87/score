import { GoalViewSchema } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { endGoal, goOn, startGoal, stopGoal } from '../../src/domain/goals/acts.ts'
import * as door from '../../src/domain/goals/door.ts'
import { goalRow, isOpenPart, ordersInForce } from '../../src/domain/goals/store.ts'
import { AT, change, newGoal, see, services, started, team, view } from './helpers.ts'

// Decision 240: the states of a goal, in any order of what a person and the runner do (LW-e).

const LATER = '2026-12-22T09:00:00.000Z'
const ACTS = ['save', 'start', 'stop', 'go on', 'end', 'begin', 'take up', 'give', 'finish part', 'end round', 'met', 'pause'] as const // prettier-ignore
const NEXT: Record<string, string[]> = {
  filling: ['waiting', 'ended'],
  waiting: ['running', 'paused', 'ended'],
  running: ['paused', 'ended'],
  paused: ['waiting', 'ended'],
  ended: [],
}

test('only the steps that there are, whole at each moment, and nothing after the end', () => {
  fc.assert(
    fc.property(fc.array(fc.constantFrom(...ACTS), { maxLength: 40 }), (acts) => {
      const sqlite = team()
      const id = newGoal(sqlite)
      let n = 0
      const rounds = 3
      const doIt: Record<(typeof ACTS)[number], () => unknown> = {
        save: () => change(sqlite, id, { text: `Words ${++n}`, added: ['birch'], end: { kind: 'rounds', rounds } }), // prettier-ignore
        start: () => startGoal(sqlite, id, goalRow(sqlite, id).version, { services, now: AT }),
        stop: () => stopGoal(sqlite, id, AT),
        'go on': () => goOn(sqlite, id, { services, now: AT }),
        end: () => endGoal(sqlite, id, AT),
        begin: () => door.beginRound(sqlite, id, { commit: 'c', services, now: AT }),
        'take up': () => door.goOnWithRound(sqlite, id, AT),
        give: () => door.givePart(sqlite, id, { from: open()!, to: 'birch', words: 'x' }, AT),
        'finish part': () => door.endPart(sqlite, id, open()!, { state: 'done', result: null, commit: `c${++n}`, found: false }, AT), // prettier-ignore
        'end round': () => door.endRound(sqlite, id, AT),
        met: () => door.finishGoal(sqlite, id, { met: true, note: null }, AT),
        pause: () => door.pauseGoal(sqlite, id, { reason: 'limit', note: null }, AT),
      }
      const open = () => view(sqlite, id).parts.findLast(isOpenPart)?.id
      for (const act of acts) {
        const before = view(sqlite, id)
        const inForce = ordersInForce(sqlite, goalRow(sqlite, id))
        try {
          doIt[act]()
        } catch {
          // Refused: nothing of it may have been written.
          expect(view(sqlite, id)).toEqual(before)
          continue
        }
        const after = GoalViewSchema.parse(view(sqlite, id))
        if (after.state !== before.state) expect(NEXT[before.state]).toContain(after.state)
        if (before.state === 'ended') expect(after).toEqual(before)
        expect(after.round).toBeGreaterThanOrEqual(before.round)
        // It started, if it did, by the card's own limit, and what a round works by doesn't change under it.
        expect(after.round).toBeLessThanOrEqual(before.round > 0 ? 10 : 1)
        if (after.round === before.round && before.round > 0)
          expect(ordersInForce(sqlite, goalRow(sqlite, id))).toEqual(inForce)
        if (after.state === 'ended') expect(after.parts.some(isOpenPart)).toBe(false)
        expect(after.round > 0 && after.startedAt === null).toBe(false)
      }
    }),
    { numRuns: 120 },
  )
})

test('a change holds from the next round, and the round that runs keeps its own words', () => {
  const sqlite = team()
  const id = started(sqlite, { doneWhen: [see('a', 'Old words')], end: { kind: 'rounds', rounds: 2 } }) // prettier-ignore
  const { partId } = door.beginRound(sqlite, id, { commit: 'c', services, now: AT })
  change(sqlite, id, { doneWhen: [see('a', 'New words')], end: { kind: 'rounds', rounds: 5 } })
  expect(view(sqlite, id)).toMatchObject({
    ...{ changed: true, end: { rounds: 2 }, lines: [{ words: 'Old words' }] },
    orders: { end: { rounds: 5 }, doneWhen: [{ words: 'New words' }] },
  })
  door.endPart(sqlite, id, partId!, { state: 'done', result: null, commit: 'c2', found: false }, AT)
  door.endRound(sqlite, id, AT)
  door.beginRound(sqlite, id, { commit: 'c2', services, now: AT })
  expect(view(sqlite, id)).toMatchObject({ changed: false, round: 2, end: { rounds: 5 }, lines: [{ words: 'New words' }] }) // prettier-ignore
  // Not fewer rounds than have begun.
  expect(() => change(sqlite, id, { end: { kind: 'rounds', rounds: 1 } })).toThrow('at least 2')
})

test('it isn’t met while other words or another line wait to be worked by', () => {
  const sqlite = team()
  const id = started(sqlite, { doneWhen: [see('a')] })
  const round = (commit: string) => {
    const { partId } = door.beginRound(sqlite, id, { commit, services, now: AT })
    const tick = { by: partId, met: true, commit, note: null }
    for (const { id: lineId } of view(sqlite, id).lines) door.tickLine(sqlite, id, { ...tick, lineId }, AT) // prettier-ignore
    door.endPart(sqlite, id, partId!, { state: 'done', result: null, commit: null, found: true }, AT) // prettier-ignore
    door.endRound(sqlite, id, AT)
  }
  const met = () => door.finishGoal(sqlite, id, { met: true, note: null }, AT)
  round('c1')
  change(sqlite, id, { doneWhen: [see('a'), see('b')] })
  expect(met).toThrow('waits for the next round')
  round('c1')
  change(sqlite, id, { text: 'Tidy the other list.' })
  expect(met).toThrow('waits for the next round')
  round('c1')
  // Who else may work on it, or when it ends, asks for no other work.
  change(sqlite, id, { end: { kind: 'rounds', rounds: 7 } })
  met()
  expect(view(sqlite, id).ended?.outcome).toBe('met')
})

test('in the last round other words or lines need one more round, or a time still to come', () => {
  const sqlite = team()
  const id = started(sqlite, { doneWhen: [see('a')], end: { kind: 'rounds', rounds: 1 } })
  door.beginRound(sqlite, id, { commit: 'c', services, now: AT })
  const before = view(sqlite, id)
  const said = 'This is the last round. Give the goal one more round for this change.'
  expect(() => change(sqlite, id, { text: 'Other words' })).toThrow(said)
  expect(() => change(sqlite, id, { doneWhen: [see('a'), see('b')] })).toThrow(said)
  const late = { text: 'Other words', end: { kind: 'time' as const, at: AT } }
  expect(() => change(sqlite, id, late)).toThrow('still to come')
  expect(view(sqlite, id)).toEqual(before)
  // What asks for no other work may change.
  change(sqlite, id, { added: [] })
  change(sqlite, id, { text: 'Other words', end: { kind: 'rounds', rounds: 2 } })
  // Nor can the round be taken away again while the change waits for it.
  expect(() => change(sqlite, id, { end: { kind: 'rounds', rounds: 1 } })).toThrow(said)
})

test('no round after the end that the person chose', () => {
  const sqlite = team()
  const finishRound = (id: string, now: string) => {
    const begun = door.beginRound(sqlite, id, { commit: 'c', services, now })
    if (!begun.partId) return begun.refused
    door.endPart(sqlite, id, begun.partId, { state: 'done', result: null, commit: 'd', found: false }, now) // prettier-ignore
    door.endRound(sqlite, id, now)
    return null
  }
  const two = started(sqlite, { end: { kind: 'rounds', rounds: 2 } })
  expect([1, 2, 3].map(() => finishRound(two, AT))).toEqual([null, null, 'over'])
  endGoal(sqlite, two, AT)
  const timed = started(sqlite, { end: { kind: 'time', at: LATER } })
  expect(finishRound(timed, AT)).toBeNull()
  expect(finishRound(timed, LATER)).toBe('over')
})

test('it is met only when each line is', () => {
  const sqlite = team()
  const id = started(sqlite, { doneWhen: [see('a'), { id: 'b', kind: 'command', words: 'make test' }] }) // prettier-ignore
  const { partId } = door.beginRound(sqlite, id, { commit: 'c', services, now: AT })
  const met = () => door.finishGoal(sqlite, id, { met: true, note: 'All there.' }, AT)
  const tick = (lineId: string, by: string | null, met = true) =>
    door.tickLine(sqlite, id, { lineId, by, met, commit: 'c', note: null }, AT)
  expect(met).toThrow('a line')
  tick('a', partId)
  expect(() => tick('b', partId)).toThrow('run by Score')
  tick('b', null, false)
  expect(met).toThrow('a line')
  tick('b', null)
  met()
  expect(view(sqlite, id)).toMatchObject({ state: 'ended', ended: { outcome: 'met', note: 'All there.' } }) // prettier-ignore
})

test.each([
  ['Write what you want.', { text: ' ' }],
  ['There is no agent called @dune that can work on a goal.', { text: 'Ask @dune' }],
  ['Choose the agent that starts.', { starts: 'gone' }],
  ['Choose a time that is still to come.', { end: { kind: 'time' as const, at: AT } }],
  ['Score can’t run one of the commands under “Done when”.', { doneWhen: [{ id: 'a', kind: 'command' as const, words: 'rm x' }] }], // prettier-ignore
  ['atlas has no such screen. You can turn one on on its page.', { screens: { atlas: 'desktop' as const } }], // prettier-ignore
  ['Two lines are the same one. Reload the page.', { doneWhen: [see('a'), see('a')] }],
])('no start: %s', (problem, orders) => {
  const sqlite = team()
  const id = newGoal(sqlite)
  change(sqlite, id, orders)
  const start = (with_ = services as object) =>
    startGoal(sqlite, id, goalRow(sqlite, id).version, { services: with_, now: AT })
  expect(start).toThrow(problem)
  expect(() => start({})).toThrow('can’t start long work yet')
  expect(view(sqlite, id).state).toBe('filling')
})
