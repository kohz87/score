import { expect, test } from 'vitest'
import { chatOpened } from '../../src/domain/work-status/lists.ts'
import {
  chat,
  goal,
  home,
  list,
  NOW,
  over,
  pause,
  put,
  read,
  s,
  seen,
  sqlite,
  tick,
  turn,
} from './world.ts'

// Decision 260, what the review found: when a failure is no news any more, and what still waits for the person.

const kinds = () => home().lines.map(({ jobId, kind }) => [jobId, kind])

test('a goal or an exchange that ended well settles what failed on the way', () => {
  const jobId = chat('settled')
  const step = goal(jobId, 'g')
  step('one', 1, 'b')
  over('one', 'failed')
  step('two', 1, 'a')
  over('two', 'completed')
  sqlite.exec("UPDATE goals SET state = 'ended', outcome = 'met', ended_at = updated_at")
  expect(kinds()).toEqual([])

  // By the exchange that ended well, but not by another turn of it, nor when it fails after that.
  const ends = (id: string, state: string, outcome: string | null) =>
    sqlite.prepare('UPDATE exchanges SET state = ?, outcome = ?, updated_at = ? WHERE id = ?').run(state, outcome, tick(), id) // prettier-ignore
  const asked = { kind: 'ask', from_agent_id: 'a', to_agent_id: 'b', state: 'live', job_id: jobId }
  put('exchanges', { ...asked, id: 'e' })
  turn('held', jobId, { agent_id: 'b', chain_id: 'z', exchange_id: 'e' })
  over('held', 'failed')
  turn('again', jobId, { agent_id: 'c', chain_id: 'w', exchange_id: 'e' })
  over('again', 'completed')
  expect(kinds()).toEqual([[jobId, 'failed']])
  ends('e', 'stopped', null)
  expect(kinds()).toEqual([[jobId, 'failed']])
  ends('e', 'done', 'no_decision')
  expect(kinds()).toEqual([[jobId, 'failed']])
  ends('e', 'done', 'answered')
  expect(kinds()).toEqual([])
  turn('late', jobId, { agent_id: 'b', exchange_id: 'e' })
  over('late', 'failed')
  expect(kinds()).toEqual([[jobId, 'failed']])
})

test('one message to two: that the other one ends well later is no answer to the failure of the first', () => {
  const jobId = chat('both')
  turn('first', jobId, { agent_id: 'a', chain_id: 'x' })
  over('first', 'failed')
  turn('second', jobId, { agent_id: 'b', chain_id: 'x' })
  over('second', 'completed')
  expect(kinds()).toEqual([[jobId, 'failed']])
  // Its own next turn is.
  turn('third', jobId, { agent_id: 'a', chain_id: 'y' })
  over('third', 'completed')
  expect(kinds()).toEqual([])
})

test('the state is that of the newest turn, and the finished list of before stays beside it', () => {
  const jobId = chat('newest')
  list(turn('old', jobId), s('Read', 'done'))
  over('old', 'completed')
  turn('new', jobId)
  expect(seen(read(jobId))).toEqual([['coder', 'works', 'Read: done']])
  expect(read(jobId).agents[0]).toMatchObject({ runId: 'new', messageId: 'm-new', endedAt: null })
  over('new', 'failed')
  expect(seen(read(jobId))).toEqual([['coder', 'failed', 'Read: done']])
  expect(read(jobId).agents[0]).toMatchObject({ runId: 'new' })
  expect(kinds()).toEqual([[jobId, 'failed']])
})

test('only a pause that an answer can still move on waits for the person', () => {
  const [moves, closed, nothing, gone] = ['moves', 'closed', 'nothing', 'gone'].map((name) =>
    chat(name),
  )
  pause('e1', moves!)
  pause('e2', closed!)
  sqlite.prepare("UPDATE jobs SET state = 'closed' WHERE id = ?").run(closed!)
  // Its turn was never kept, or there is no reason any more: every answer would be refused.
  pause('e3', nothing!, { held: null })
  pause('e4', nothing!, { pause_reason: null })
  pause('e5', gone!, {
    pause_reason: 'no_decision',
    held: null,
    from_agent_id: 'left',
    to_agent_id: 'left',
  })
  put('coding_agents', { id: 'left', name: 'Left', runtime: 'codex', removed_at: NOW })
  expect(kinds()).toEqual([[moves, 'asks']])
})

test('a deleted answer takes its failure with it, and an undone delete brings it back', () => {
  const jobId = chat('deleted')
  turn('bad', jobId)
  put('messages', { id: 'm-bad', job_id: jobId, room_id: 'deleted', author_kind: 'agent', created_at: tick(), deleted_at: NOW }) // prettier-ignore
  over('bad', 'failed')
  expect(kinds()).toEqual([])
  sqlite.exec('UPDATE messages SET deleted_at = NULL')
  expect(kinds()).toEqual([[jobId, 'failed']])
})

test('beginning anew with the history is no failure', () => {
  const jobId = chat('reset')
  turn('was', jobId)
  sqlite.exec("UPDATE runs SET status = 'interrupted', error = 'history_reset', ended_at = started_at; UPDATE message_runs SET state = 'failed'") // prettier-ignore
  expect(kinds()).toEqual([])
  expect(chatOpened(sqlite, jobId, NOW)).toEqual([])
})
