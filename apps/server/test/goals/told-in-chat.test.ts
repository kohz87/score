import { afterEach, expect, test } from 'vitest'
import { goalsTold } from '../../src/domain/goals/told-in-chat.ts'
import { endGoal } from '../../src/domain/goals/acts.ts'
import { nameOf } from '../../src/domain/plain-names.ts'
import { goalRow } from '../../src/domain/goals/store.ts'
import { insertRow } from '../db-helpers.ts'
import { AT, change, newGoal, ROOM } from './helpers.ts'
import { ask, said, world, type World } from './work-helpers.ts'

// What the next turn of a goal's chat is told (decision 256).

let w: World
afterEach(async () => {
  expect(w.errors).toEqual([])
  await w.close()
})
const jobOf = () => goalRow(w.sqlite, w.id).job_id
const told = () =>
  goalsTold(w.sqlite, { room_id: ROOM, job_id: jobOf(), agent_id: 'atlas', purpose: null })
let turns = 0
/** A turn of the chat that was given `input` and ended with this status. */
function turn(input: string, status: string) {
  const [turnId, messageId] = [`turn-${++turns}`, `answer-${turns}`]
  const { message_id: parent } = goalRow(w.sqlite, w.id)
  insertRow(w.sqlite, 'messages', {
    ...{ id: messageId, room_id: ROOM, job_id: jobOf(), author_kind: 'agent', author_agent_id: 'atlas' }, // prettier-ignore
    ...{ to: '[]', refs: '[]', parts: '[]', streaming: 0, created_at: AT, updated_at: AT },
  })
  insertRow(w.sqlite, 'runs', {
    ...{ id: `run-${turnId}`, profile: 'atlas', origin: 'score', score_turn_id: turnId, status },
    ...{ started_at: AT, updated_at: AT, runtime: 'codex' },
  })
  // As `completeMessageRun` leaves it, however the run ended.
  insertRow(w.sqlite, 'message_runs', {
    ...{ turn_id: turnId, message_id: messageId, run_id: `run-${turnId}`, room_id: ROOM },
    ...{ job_id: jobOf(), agent_id: 'atlas', chain_id: parent, parent_message_id: parent, hop: 0 },
    ...{ input: 'Hello', admission_input: input, agents: '[]', state: 'completed', created_at: AT },
  })
}
const met = async () => {
  w = await world({ end: { kind: 'rounds', rounds: 1 } })
  await w.end({ reply: `The whole list.${said('Done', { nothing_left: true }).slice(5)}` })
}
const hide = (id: string) =>
  w.sqlite.prepare('UPDATE messages SET deleted_at = ? WHERE id = ?').run(AT, id)

test('a turn that failed or was stopped doesn’t count as told; one that ended well does (LW-t-21)', async () => {
  await met()
  const first = told()
  expect(first).toContain('> The whole list.')
  for (const status of ['failed', 'cancelled', 'interrupted']) {
    turn(first!, status)
    expect([status, told()]).toEqual([status, first])
  }
  turn(first!, 'completed')
  expect(told()).toBeNull()
})

test('with its card deleted or gone back behind, nothing is told of a goal; with its end deleted, not the answer (LW-t-22)', async () => {
  await met()
  hide(`goal:${w.id}:end`)
  expect(told()).toContain('It ended as met')
  expect(told()).toContain('Its answer was deleted from this chat.')
  expect(told()).not.toContain('The whole list.')
  hide(goalRow(w.sqlite, w.id).message_id)
  expect(told()).toBeNull()
})

test('a card that was put away is told once as never started, one without words not at all (LW-t-23)', async () => {
  await met()
  turn(told()!, 'completed')
  const empty = newGoal(w.sqlite, '')
  endGoal(w.sqlite, empty, AT)
  expect(told()).toBeNull()
  const id = newGoal(w.sqlite, 'Count the pages.')
  expect(told()).toBeNull()
  endGoal(w.sqlite, id, AT)
  const said = told()!
  expect(said).toContain('It was never started, and nothing was done for it.')
  expect(said).toContain('> Count the pages.')
  expect(said).not.toContain('It ended')
  turn(said, 'completed')
  expect(told()).toBeNull()
})

test('the answer is told as the one of who gave it, also when another agent was to start next (LW-t-24)', async () => {
  w = await world({ end: { kind: 'rounds', rounds: 3 } })
  await w.end({ reply: ask('birch') })
  await w.end({ reply: said('Looked') })
  await w.end({ reply: said('First part') })
  change(w.sqlite, w.id, { starts: 'birch', added: ['atlas'] })
  await w.endGoal()
  expect(told()).toContain(`The last answer, by ${nameOf(w.sqlite, 'atlas')}, from round 1;`)
})
