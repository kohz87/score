import { ChatShorteningsSchema } from '@score/contract'
import { expect, test } from 'vitest'
import { assertIdle } from '../../src/code/copies/copy-chat.ts'
import {
  beginCompaction,
  chatOfSession,
  chatSize,
  hasSeveralAgents,
  noteShortened,
  noteSize,
  noteSummary,
  noteWindow,
  percentOf,
  shorteningsOf,
  shorteningSummary,
} from '../../src/domain/coding-context.ts'
import { stopJob } from '../../src/domain/exchanges/decisions.ts'
import { sessionFor } from '../../src/domain/job-sessions.ts'
import { chat, goal, over, put, sqlite, tick, turn } from '../work-status/world.ts'

// What Score keeps of the size of a Claude Code chat, on the real tables.

const its = (runId: string, jobId: string) => ({ runId, jobId, agentId: 'coder', now: tick() })
const session = (jobId: string) =>
  put('coding_sessions', {
    ...{ job_id: jobId, agent_id: 'coder', session_id: `cli-${jobId}` },
    ...{ updated_at: tick() },
  })
const size = (runId: string, jobId: string, used: number) =>
  noteSize(sqlite, its(runId, jobId), { used, model: 'm' })
const lines = (roomId: string) =>
  ChatShorteningsSchema.shape.items.parse(shorteningsOf(sqlite, roomId))

test('a model that holds less than 400,000 is full where it ends', () => {
  const job = chat('a')
  session(job)
  turn('r1', job)
  size('r1', job, 100_000)
  // What the model holds comes at the end of a turn only.
  expect(chatSize(sqlite, { jobId: job, agentId: 'coder' })).toBeNull()
  noteWindow(sqlite, its('r1', job), 200_000)
  expect(chatSize(sqlite, { jobId: job, agentId: 'coder' })).toMatchObject({
    ...{ window: 200_000, used: 100_000, autoCompactAt: 167_000 },
  })
  noteWindow(sqlite, its('r1', job), 1_000_000)
  expect(chatSize(sqlite, { jobId: job, agentId: 'coder' })).toMatchObject({ window: 400_000 })
  expect([percentOf(100_000, 200_000), percentOf(100_000, 1_000_000), percentOf(1, null)]).toEqual([
    ...[50, 25, null],
  ])
})

test('another model: not known until the end of its turn', () => {
  const job = chat('a')
  session(job)
  turn('r1', job)
  size('r1', job, 100_000)
  noteWindow(sqlite, its('r1', job), 1_000_000)
  noteSize(sqlite, its('r1', job), { used: 110_000, model: 'another' })
  expect(chatSize(sqlite, { jobId: job, agentId: 'coder' })).toBeNull()
})

test('while a goal is at work the meter is of the goal’s room, and its line stands in the chat too', () => {
  const job = chat('a')
  session(job)
  turn('r1', job)
  size('r1', job, 40_000)
  noteWindow(sqlite, its('r1', job), 1_000_000)
  over('r1', 'completed')
  const of = () =>
    chatOfSession(sqlite, {
      agentId: 'coder',
      sessionId: sessionFor(sqlite, { roomId: 'a', jobId: job, agentId: 'coder' }),
    })!
  const work = goal(job, '1')
  // Its first turn there hasn't begun: what is known is the chat's own.
  expect(of().jobId).toBe(job)
  work('g1', 1)
  const { job_id: there } = sqlite.prepare('SELECT job_id FROM goal_rooms').get() as {
    job_id: string
  }
  session(there)
  expect(of().jobId).toBe(there)
  size('g1', there, 364_000)
  const told = noteShortened(sqlite, its('g1', there), { byYou: false, before: 364_000 })
  expect(told).toMatchObject([{ type: 'session.compacted', data: { roomId: there.slice(4) } }])
  size('g1', there, 88_000)
  noteWindow(sqlite, its('g1', there), 1_000_000)
  const line = { before: 91, after: 22, byYou: false, hasSummary: false }
  expect(lines('a')).toMatchObject([{ ...line, jobId: job, inGoal: true, messageId: null }])
  expect(lines(there.slice(4))).toMatchObject([{ ...line, jobId: there, inGoal: false }])
  sqlite.exec("UPDATE goals SET state = 'ended'")
  expect(of().jobId).toBe(job)
  expect(chatSize(sqlite, of())).toMatchObject({ used: 40_000 })
  expect(lines('a')).toHaveLength(1)
})

test('a room’s lines are its own', () => {
  const [one, two] = [chat('a'), chat('b')]
  for (const job of [one, two]) {
    session(job)
    turn(`r-${job}`, job)
    noteShortened(sqlite, its(`r-${job}`, job), { byYou: false, before: 1 })
  }
  expect(lines('a').map(({ jobId }) => jobId)).toEqual([one])
})

test('what it kept is redacted like all that a program says', () => {
  const job = chat('a')
  turn('r1', job)
  const secret = ['ghp', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('_')
  noteShortened(sqlite, its('r1', job), { byYou: false, before: 1 })
  noteSummary(sqlite, its('r1', job), `Push with ${secret} to the server.`)
  const [line] = lines('a')
  const kept = shorteningSummary(sqlite, line!.id)!
  expect(kept).toContain('to the server.')
  expect(kept).not.toContain(secret)
})

test('a shortening that you asked for is told once by its answer, not beside it', () => {
  const job = chat('a')
  session(job)
  put('runs', { id: 'c1', status: 'running', profile: 'coder', started_at: tick() })
  beginCompaction(sqlite, 'c1', { jobId: job, agentId: 'coder' })
  expect([
    ...noteShortened(sqlite, its('c1', job), { byYou: true, before: 248_000 }),
    ...noteSummary(sqlite, its('c1', job), 'Kept.'),
    ...size('c1', job, 72_000),
    ...noteWindow(sqlite, its('c1', job), 1_000_000),
  ]).toEqual([])
  expect(lines('a')).toMatchObject([{ byYou: true, before: 62, after: 18, hasSummary: true }])
})

test('Stop of the chat finds the compaction in its goal’s room too', () => {
  const [job, other] = [chat('a'), chat('b')]
  goal(job, '1')
  const { job_id: there } = sqlite.prepare('SELECT job_id FROM goal_rooms').get() as {
    job_id: string
  }
  for (const [runId, jobId] of [
    ['c1', job],
    ['c2', there],
    ['c3', other],
  ] as const) {
    put('runs', { id: runId, status: 'running', profile: 'coder', started_at: tick() })
    beginCompaction(sqlite, runId, { jobId, agentId: 'coder' })
  }
  const stopped = stopJob(sqlite, job, tick()).running.map(({ runId }) => runId)
  expect(stopped.sort()).toEqual(['c1', 'c2'])
})

test('while its chat is summed up nothing is done to the copy of its project', () => {
  const its = { jobId: chat('a'), agentId: 'coder' }
  put('runs', { id: 'c1', status: 'running', profile: 'coder', started_at: tick() })
  beginCompaction(sqlite, 'c1', its)
  expect(() => assertIdle(sqlite, its)).toThrow('The agent is summing up this chat.')
  expect(() => assertIdle(sqlite, { ...its, agentId: 'lead' })).not.toThrow()
  over('c1', 'cancelled')
  expect(() => assertIdle(sqlite, its)).not.toThrow()
})

test('a line says whose chat it was only where several agents are', () => {
  chat('one', { members: '["coder"]' })
  chat('two', { members: '["coder","lead"]' })
  chat('own', { members: '["coder","lead"]', kind: 'direct' })
  expect(['one', 'two', 'own'].map((id) => hasSeveralAgents(sqlite, id))).toEqual([
    false,
    true,
    false,
  ])
})
