import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { workOrigin, type WorkOrigin } from '../../src/domain/work/origin.ts'
import { insertRow } from '../db-helpers.ts'
import { openedApp } from '../runtimes/coding-switch-helpers.ts'
import { exchangeHarness } from './exchange-harness.ts'
import { repeatingWorld } from './repeating/repeating-helpers.ts'

// RT.CC-1: an opening is written as the person's whoever started it, so who began the work is read from what stands beside it.

let h: ReturnType<typeof exchangeHarness>
let sqlite: DatabaseSync
const NOW = '2026-12-23T08:00:00.000Z'
beforeEach(() => {
  h = exchangeHarness()
  sqlite = h.db.sqlite
})
afterEach(() => h.close())

let n = 0
function job(source: object | string | null): string {
  const id = `job-${++n}`
  insertRow(sqlite, 'jobs', {
    ...{ id, room_id: 'team', title: 'Job', session_scheme: 'job', state: 'done', is_default: 0 },
    ...{ created_at: NOW, updated_at: NOW },
    source: typeof source === 'object' && source ? JSON.stringify(source) : source,
  })
  return id
}
function message(jobId: string, author: 'you' | 'agent' = 'you'): string {
  const id = `m-${++n}`
  insertRow(sqlite, 'messages', {
    ...{
      id,
      room_id: 'team',
      job_id: jobId,
      author_kind: author,
      to: '[]',
      parts: '[]',
      refs: '[]',
    },
    ...{ author_agent_id: author === 'agent' ? 'lead' : null, streaming: 0 },
    ...{ created_at: NOW, updated_at: NOW },
  })
  return id
}
const source = (kind?: string, triggerId = 'one') => ({
  ...{ app: 'Test', ref: 'one', title: null, link: null, triggerId, missing: [] },
  ...(kind ? { kind } : {}),
})
function task(began: 'schedule' | 'outside' | null, messageId: string | null = null): string {
  const id = `st_${++n}`
  insertRow(sqlite, 'score_tasks', {
    ...{ id, n, title: 'Task', status: 'todo', created_by: 'lead', origin: 'agent', began },
    ...{ message_id: messageId, created_at: NOW, updated_at: NOW },
  })
  return id
}
const of = (jobId: string, chainId: string) => workOrigin(sqlite, { chainId, jobId })

test('in a group chat the job’s source says it, for its opening and for what the agents wrote after it', () => {
  const rows: [object | string | null, WorkOrigin][] = [
    [null, 'person'],
    [source('schedule'), 'schedule'],
    [source('trigger'), 'outside'],
    // Every job from before RT.R5 that has a source is a trigger's.
    [source(), 'outside'],
    [source('task', task(null)), 'person'],
    [source('task', task('schedule')), 'schedule'],
    [source('task', task('outside')), 'outside'],
    [source('task', 'st_gone'), 'outside'],
    ['{"kind":"schedule"}', 'outside'],
  ]
  for (const [stored, origin] of rows) {
    const id = job(stored)
    const at = JSON.stringify(stored)
    expect(of(id, message(id)), at).toBe(origin)
    expect(of(id, message(id, 'agent')), at).toBe(origin)
    expect(of(id, 'no-such-message'), at).toBe(origin)
    // What the person writes there later is theirs.
    expect(of(id, message(id)), at).toBe('person')
  }
})

test('in a Direct chat, which has one job for everything, the opening message says it', () => {
  const thread = job(null)
  message(thread)
  const fired = message(thread)
  insertRow(sqlite, 'score_repeating', {
    ...{ id: 'rj_1', agent_id: 'lead', title: 'Job', prompt: 'x', schedule: 'every 1h' },
    ...{ timezone: 'UTC', enabled: 0, anchor_at: NOW, created_at: NOW, updated_at: NOW },
  })
  const fire = (due_at: string, message_id: string, how: object) =>
    insertRow(sqlite, 'score_fires', {
      ...{ repeating_id: 'rj_1', due_at, outcome: 'started', message_id, noted_at: NOW, ...how },
    })
  fire(NOW, fired, {})
  // RT.CC-2: "Now" is the person's only when a person pressed it.
  const [pressed, byHand] = [message(thread), message(thread)]
  fire('2026-12-23T08:01:00.000Z', pressed, { by_hand: 1, pressed: 1 })
  fire('2026-12-23T08:02:00.000Z', byHand, { by_hand: 1 })
  expect([of(thread, pressed), of(thread, byHand)]).toEqual(['person', 'schedule'])
  const opened = message(thread)
  h.db.tx((tx) => openedApp(tx, opened, NOW))
  const [byPerson, bySchedule] = [message(thread), message(thread)]
  task(null, byPerson)
  task('schedule', bySchedule)
  expect(
    [fired, opened, byPerson, bySchedule, message(thread)].map((id) => of(thread, id)),
  ).toEqual(['schedule', 'outside', 'person', 'schedule', 'person'])
})

test('a repeating job in a group chat: a press of “Run now” is the person’s, each time by itself (RT.CC-2)', () => {
  const r = repeatingWorld()
  try {
    const { id } = r.make({ schedule: 'every 1h', deliverTo: 'team' })
    const origins = [true, false, undefined].map((pressed) => {
      if (pressed === undefined) r.next(id)
      else if (pressed) r.runNow(id)
      else r.fire(id, r.at(), { byHand: true })
      const { job_id: jobId, message_id: chainId } = r
        .fires(id)
        .find((one) => one.outcome === 'started' && one.due_at === r.at())!
      const origin = workOrigin(r.db.sqlite, { chainId: chainId!, jobId: jobId! })
      r.stop(jobId!)
      r.settle()
      r.now += 1000
      return origin
    })
    expect(origins).toEqual(['person', 'schedule', 'schedule'])
  } finally {
    r.close()
  }
})
