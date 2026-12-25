import { jobsOfPort } from '../../src/hermes/fake/copy-source.ts'
import { setTimeout as wait } from 'node:timers/promises'
import { afterEach } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import type { ScoreDb } from '../../src/db/index.ts'
import { insertRoom } from '../../src/domain/rooms.ts'
import { deriveTaskEvents } from '../../src/domain/tasks.ts'
import { enginePort } from '../../src/engines/registry.ts'
import type { HermesPort } from '../../src/hermes/index.ts'
import { createIngest, type Ingest } from '../../src/hub/ingest.ts'
import type { FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import { buildScoreWork } from '../../src/start-server-work.ts'
import { type copyOf, engineOn, rows, USAGE } from './engine-helpers.ts'

// The part of a server that does tasks and repeating jobs, put together as `start-server.ts` does (RT.R5-7), with a clock of the
// test's own. Hermes throws on every call; only whether Score holds all work is Score's own answer.

export const T0 = Date.parse('2026-12-21T08:00:00.000Z') // a Monday
export const MIN = 60_000
export const DAY = 1440 * MIN
export const iso = (ms: number) => new Date(ms).toISOString()

export interface Clock {
  now: number
  hold: string | null
}

/** `status` is what Score remembers of Hermes and asks nobody. */
const hermes = (clock: Clock, asked: string[]) => {
  const known: Record<string, unknown> = {
    executionHold: () => clock.hold,
    status: () => ({ state: 'offline', compatibility: { disabled: [] } }),
  }
  return new Proxy(known, {
    get: (_, method) =>
      typeof method === 'symbol' || method === 'then'
        ? undefined
        : (known[method] ??
          (() => {
            asked.push(method)
            throw new Error(`Hermes is away: ${method}`)
          })),
  }) as unknown as HermesPort
}

/** Says which work it did, so that a task can't be ended with the words of another turn; of a task (from 100 on) also that it is done. */
const script = (request: { messages: unknown }): FakeStep[] => {
  const word = [...JSON.stringify(request.messages).matchAll(/Do (work-\d+)/g)].at(-1)?.[1]
  const end = Number(word?.slice('work-'.length)) >= 100 ? '\nTASK DONE' : ''
  return [
    { event: { kind: 'text', text: 'Did ' } },
    { wait: 1 },
    { event: { kind: 'text', text: `${word}.${end}` } },
    { event: { kind: 'finish', reason: 'stop', calls: [], usage: USAGE, state: null } },
  ]
}

const closing = new Set<() => Promise<void>>()
afterEach(async () => {
  for (const close of closing) await close()
})

export function addTeam(db: ScoreDb, id = 'team') {
  const room = { id, name: `#${id}`, kind: 'room' as const, leadAgentId: 'builder' }
  insertRoom(db.sqlite, { ...room, members: ['builder', 'reviewer'] }, iso(T0))
  db.sqlite.prepare("UPDATE rooms SET routing = 'exchanges' WHERE id = ?").run(id)
}

/** A server on this database, in the order of a start. `recovered` runs when both recoveries are over. */
export async function serve(
  { db, ingest: plain }: ReturnType<typeof copyOf>,
  clock: Clock,
  { every = null, recovered }: { every?: number | null; recovered?: () => void } = {},
) {
  const errors: unknown[] = []
  const asked: string[] = []
  const onError = (error: unknown) => void errors.push(error)
  const now = () => clock.now
  // Its clock is the machine's.
  await plain.close()
  const ingest: Ingest = createIngest(db, { clock: now, deriveEvents: deriveTaskEvents })
  const engineClock = {
    now,
    sleep: (ms: number, signal: AbortSignal) => wait(ms, undefined, { signal }),
  }
  const { engine, provider } = engineOn(
    { db, ingest },
    { scripts: script, onError, clock: engineClock, frozen: () => clock.hold },
  )
  const raw = hermes(clock, asked)
  const guarded = enginePort({ port: raw, db, score: engine })
  const work = buildScoreWork({
    source: jobsOfPort(raw),
    ...{ db, ingest, guarded, provider: () => provider, onError, clock: now, every },
  })
  await engine.recover()
  await work.recover()
  // Asking is not enough: nothing starts before the last step.
  work.wake()
  recovered?.()
  const port = enginePort({ port: guarded, own: work.own })
  const app = buildApp({
    ...{ config: loadConfig({ SCORE_MODE: 'fake' }), logger: false, db, ingest, port, clock: now },
    ...{ work, orchestrator: {} as never },
  })
  await app.ready()
  work.start(app)
  let open = true
  const close = async () => {
    if (!open) return
    open = false
    closing.delete(close)
    // As `ServerLifecycle` does: nothing starts any more, then the turns, then the store.
    await work.close()
    await engine.close()
    await app.close()
    await ingest.close()
  }
  closing.add(close)
  return { app, port, work, ingest, errors, asked, close, tick: () => app.repeating!.tick() }
}
export type Served = Awaited<ReturnType<typeof serve>>

/** Every turn has ended, nothing waits that could start, and every end is stored. */
const atRest = (db: ScoreDb) =>
  !rows(
    db,
    `SELECT 1 FROM message_runs WHERE state IN ('pending', 'active') UNION ALL SELECT 1 FROM room_queue
     UNION ALL SELECT 1 FROM score_tasks WHERE status IN ('ready', 'running') LIMIT 1`,
  ).length
export async function rest(db: ScoreDb, { errors }: Served) {
  for (let i = 0; i < 1500; i += 1) {
    if (atRest(db)) return
    await wait(2)
  }
  const left = ['score_tasks', 'score_fires', 'room_queue'].map((t) =>
    rows(db, `SELECT * FROM ${t}`),
  )
  throw new Error(
    `Not at rest: ${JSON.stringify([errors.map((e) => (e instanceof Error ? e.stack : e)), left])}`,
  )
}
export const openings = (db: ScoreDb) =>
  rows(db, "SELECT id, parts, created_at FROM messages WHERE author_kind = 'you' ORDER BY rowid")
