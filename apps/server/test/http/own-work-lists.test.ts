import { RepeatingJobsResponseSchema } from '@score/contract'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { BOARD_READ_MS } from '../../src/engines/own-work.ts'
import { HttpError } from '../../src/errors.ts'
import type { FakePort } from '../../src/hermes/fake/fake-port.ts'
import { ownWorkApp, type OwnWorkApp } from './own-work-helpers.ts'

// The lists of tasks and repeating jobs with Hermes there, away, silent and wrong: its part may be missing, never unsaid.

const JOB = { title: 'Morning', prompt: 'Sum up.', schedule: '0 9 * * *', timezone: 'UTC' }
let w: OwnWorkApp
beforeEach(async () => {
  w = await ownWorkApp()
  await w.hermes.createTask({ title: 'Old', assignee: 'builder' }, 'old')
  await w.hermes.createRoutine(
    'builder',
    { title: 'Old', prompt: 'Look.', schedule: JOB.schedule },
    'j',
  )
  await w.ingest.flushListeners()
  for (const agent of ['builder', 'reviewer']) {
    expect((await w.post('/api/tasks', { title: 'New', assignee: agent })).statusCode).toBe(201)
    expect((await w.post(`/api/agents/${agent}/routines`, JOB)).statusCode).toBe(200)
  }
})
afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  await w.close()
})

type Task = { title: string; assignee: string; by?: string }
async function tasks(query = '') {
  const answer = await w.get(`/api/tasks${query}`)
  expect(answer.statusCode).toBe(200)
  const body = answer.json() as { columns: Record<string, Task[]>; unreadable?: true }
  const all = Object.values(body.columns).flat()
  return {
    unreadable: body.unreadable ?? false,
    own: all.filter((one) => one.by === 'score').length,
    theirs: all.filter((one) => one.by !== 'score').length,
  }
}
const jobs = async () => RepeatingJobsResponseSchema.parse((await w.get('/api/routines')).json())
const ownersOf = (items: { by?: string | undefined; agentId: string }[]) =>
  items.filter(({ by }) => by === 'score').map(({ agentId }) => agentId)

test('both sides are in one list, and nothing is said to be missing', async () => {
  const all = await tasks()
  expect(all).toMatchObject({ unreadable: false, own: 2 })
  expect(all.theirs).toBeGreaterThan(0)
  expect(await tasks('?agent=reviewer')).toMatchObject({ unreadable: false, own: 1 })
  expect(await tasks('?agent=designer')).toMatchObject({ unreadable: false, own: 0 })
  const { items, unreadable } = await jobs()
  expect(unreadable).toEqual([])
  expect(ownersOf(items).sort()).toEqual(['builder', 'reviewer'])
  expect(items.some(({ by }) => by === 'hermes')).toBe(true)
})

const FAILS: Record<string, () => Promise<never>> = {
  down: () => Promise.reject(new HttpError(502, 'hermes_unavailable', 'Hermes is away.')),
  broken: () => Promise.reject(new Error('EPIPE')),
  wrong: () => Promise.resolve([{ nothing: true }] as never),
  silent: () => new Promise<never>(() => undefined),
}
const failing = (hermes: FakePort, fail: () => Promise<never>) => {
  vi.spyOn(hermes, 'listTasks').mockImplementation(fail)
  vi.spyOn(hermes, 'listRoutines').mockImplementation(fail)
}
/** A read that may need the time limit to pass, on a clock of the test's. */
async function within<T>(read: () => Promise<T>): Promise<T> {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    let done = false
    const answer = read().finally(() => (done = true))
    // Turns of the loop until the read reached its limit; one limit for the whole page, however many agents.
    for (let i = 0; i < 20 && !done; i += 1) await new Promise((next) => setImmediate(next))
    await vi.advanceTimersByTimeAsync(BOARD_READ_MS)
    return await answer
  } finally {
    vi.useRealTimers()
  }
}

test.each(Object.keys(FAILS))('Hermes %s: Score’s own stay, and the gap is said', async (how) => {
  failing(w.hermes, FAILS[how]!)
  expect(await within(() => tasks())).toEqual({ unreadable: true, own: 2, theirs: 0 })
  // Nothing of Hermes is asked for an agent it doesn't have, so nothing is missing.
  expect(await tasks('?agent=reviewer')).toMatchObject({ unreadable: false, own: 1 })
  const { items, unreadable } = await within(jobs)
  expect(ownersOf(items).sort()).toEqual(['builder', 'reviewer'])
  expect(unreadable.sort()).toEqual(['builder', 'lead'])
})

test.each(Object.keys(FAILS))(
  'Hermes %s: “assigned” is an error for its own agent alone, never an empty list',
  async (how) => {
    failing(w.hermes, FAILS[how]!)
    const assigned = (id: string) => within(async () => w.get(`/api/agents/${id}/assigned`))
    expect((await assigned('builder')).statusCode).toBe(502)
    const own = await assigned('reviewer')
    expect(own.statusCode).toBe(200)
    expect(own.json().repeating).toHaveLength(1)
  },
)

test('without the team of Hermes the jobs are listed by what Score remembers', async () => {
  vi.spyOn(w.hermes, 'listAgents').mockRejectedValue(new Error('away'))
  failing(w.hermes, FAILS['down']!)
  const { items } = await jobs()
  expect(ownersOf(items).sort()).toEqual(['builder', 'reviewer'])
})

test('a job whose agent can’t have one any more is still listed', async () => {
  w.db.sqlite
    .prepare("UPDATE score_repeating SET agent_id = 'gone' WHERE agent_id = 'reviewer'")
    .run()
  expect(ownersOf((await jobs()).items).sort()).toEqual(['builder', 'gone'])
})

// U1-14e: both lists gave what the agent is asked to do to a browser that isn't paired. Every text is marked.
test('property: without pairing a list of jobs has name, agent, time and state, and says that the rest is left out', async () => {
  const secret = fc.stringMatching(/^[a-z]{1,20}$/).map((text) => `SECRET-${text}`)
  const at = '2026-12-23T00:00:00.000Z'
  const urls = [
    '/api/routines',
    '/api/agents/builder/routines',
    '/api/agents/builder/assigned',
    '/api/agents/builder',
  ]
  const [ofHermes] = await w.hermes.listRoutines('builder')
  const ofScore = (await jobs()).items.find(
    (one) => one.by === 'score' && one.agentId === 'builder',
  )!
  const list = vi.spyOn(w.hermes, 'listRoutines')
  const { sqlite } = w.db
  await fc.assert(
    fc.asyncProperty(secret, fc.boolean(), async (text, enabled) => {
      const lastFire = { at, outcome: 'failed' as const, reason: text, jobId: text }
      const theirs = {
        ...ofHermes!,
        title: 'Old',
        enabled,
        description: text,
        model: text,
        lastFire,
      }
      list.mockImplementation(async (id) => (id === 'builder' ? [theirs] : []))
      sqlite
        .prepare(
          'UPDATE score_repeating SET prompt = ?, paused_reason = ?, enabled = ?, model = ?, spend_cap_usd = 5 WHERE id = ?',
        )
        .run(
          text,
          text,
          Number(enabled),
          JSON.stringify({ model: text, provider: text }),
          ofScore.id,
        )
      sqlite
        .prepare(
          `INSERT OR REPLACE INTO score_fires (repeating_id, due_at, outcome, reason, job_id, noted_at)
           VALUES (?, ?, 'failed', ?, ?, ?)`,
        )
        .run(ofScore.id, at, text, text, at)
      for (const url of urls) {
        const open = await w.anonymous(url)
        expect([url, open.statusCode, open.body.includes('SECRET')]).toEqual([url, 200, false])
        expect(open.json().needsPairing, url).toBe(true)
        const paired = await w.get(url)
        expect(paired.json().needsPairing, url).toBeUndefined()
        // The agent page's own list comes with the agent, not from here.
        if (url === '/api/agents/builder') continue
        const read = (answer: typeof open): Record<string, unknown>[] =>
          answer.json().items ?? answer.json().repeating
        for (const [id, title] of [
          [ofHermes!.id, 'Old'],
          [ofScore.id, 'Morning'],
        ]) {
          expect(
            read(paired).find((one) => one['id'] === id),
            url,
          ).toMatchObject({
            ...{ title, description: text, model: text, lastFire },
          })
          const seen = read(open).find((one) => one['id'] === id)!
          expect(seen, url).toMatchObject({
            ...{ title, schedule: JOB.schedule, enabled, description: '' },
            ...{ descriptionComplete: false, lastFire: { ...lastFire, reason: null, jobId: null } },
          })
          for (const left of ['model', 'spendCapUsd', 'pausedReason'])
            expect(seen).not.toHaveProperty(left)
        }
      }
    }),
    { numRuns: 20 },
  )
})
