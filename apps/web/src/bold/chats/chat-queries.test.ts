import type { StreamEvent } from '@score/contract'
import { expect, test } from 'vitest'
import { allJobsQuery } from './chat-queries.ts'

const job = (id: string, roomId: string) => ({
  id,
  roomId,
  title: id,
  state: 'open',
  isDefault: false,
  holderAgentId: null,
  exchangeBudget: 8,
  jobTurnLimit: 40,
  unread: 0,
  activeAgents: [],
  lastMessageAt: null,
  messageCount: 0,
  summary: null,
  source: null,
  reportBack: null,
  spendCapUsd: null,
  recipe: null,
  createdAt: '2026-11-03T09:00:00.000Z',
  updatedAt: '2026-11-03T09:00:00.000Z',
})
const upsert = (roomId: string, id: string) =>
  ({
    seq: 1,
    ts: '2026-11-03T09:00:00.000Z',
    type: 'job.upserted',
    data: job(id, roomId),
  }) as StreamEvent

const tell = (type: string, data: object) =>
  ({ seq: 1, ts: '2026-11-03T09:00:00.000Z', type, data }) as StreamEvent

test('a job goes to its own room; one of a room that was not read is not taken for all its jobs', () => {
  const held = { a: [], b: [] }
  const made = allJobsQuery.reduce(held, upsert('b', 'j1'))
  expect(made['b']?.map(({ id }) => id)).toEqual(['j1'])
  expect(made['a']).toBe(held.a)
  expect(allJobsQuery.reduce(held, upsert('run-room', 'j2'))).toBe(held)
  const changed = { jobId: 'j1', roomId: 'b', subagents: { used: 3 } }
  expect(allJobsQuery.reduce(made, tell('subagents.changed', changed))['b']).toMatchObject([
    { id: 'j1', subagents: { used: 3 } },
  ])
  expect(allJobsQuery.reduce(made, tell('job.deleted', { id: 'j1', roomId: 'b' }))).toEqual(held)
})
