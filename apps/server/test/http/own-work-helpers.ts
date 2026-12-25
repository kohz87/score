import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { AgentDetail } from '@score/contract'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import { migrate, openDatabase } from '../../src/db/index.ts'
import { deriveBriefEvents } from '../../src/domain/briefs.ts'
import { deriveTaskEvents } from '../../src/domain/tasks.ts'
import { enginePort } from '../../src/engines/registry.ts'
import { FakePort } from '../../src/hermes/fake/fake-port.ts'
import { registerRepeatingRoutes } from '../../src/http/repeating.ts'
import { createIngest } from '../../src/hub/ingest.ts'
import {
  recordingCoding,
  recordingScore,
  storeAgent,
  storeProfile,
} from '../engines/engines-helpers.ts'
import { engineTakesWork, withOwnWork } from '../engines/own-work-helpers.ts'
import { awaitTurns } from '../helpers/await-turns.ts'
import { FakeScheduler } from '../helpers/fake-scheduler.ts'

/**
 * The whole server with the way in put together: `lead` and `builder` are Hermes', `reviewer` Score's and `designer`
 * Codex'. Hermes still has a profile of each name. `hermes` is what Hermes keeps, asked past everything.
 */
export async function ownWorkApp(over: (hermes: FakePort) => FakePort = (port) => port) {
  const back = [engineTakesWork('score', true), engineTakesWork('codex', false)]
  const dir = mkdtempSync(join(tmpdir(), 'score-own-work-'))
  const db = openDatabase(join(dir, 'score.db'))
  migrate(db, fileURLToPath(new URL('../../migrations/', import.meta.url)))
  storeProfile(db, 'reviewer', 'score')
  storeAgent(db, 'designer', 'codex')
  const scheduler = new FakeScheduler()
  const clock = () => scheduler.now()
  const ingest = createIngest(db, {
    clock,
    deriveEvents: (sqlite, drafts, context) => [
      ...deriveTaskEvents(sqlite, drafts, context),
      ...deriveBriefEvents(sqlite, drafts, context),
    ],
  })
  const replies: Record<string, string> = {}
  const hermes = new FakePort(1, { db, scheduler }, false, (req) => ({
    text: replies[req.agentId] ?? 'Done.',
    tools: [],
  }))
  await hermes.start(ingest)
  // The script's first timer is the only one armed; dropping it keeps the demo scenario out of these tests.
  scheduler.clearTimeout(0)
  const profiles = await hermes.listAgentDetails()
  const as = (id: string, runtime: 'score' | 'codex') =>
    ({ ...profiles.find((agent) => agent.id === id)!, runtime }) as AgentDetail
  const { score } = recordingScore([], { agents: async () => [as('reviewer', 'score')] })
  const { coding } = recordingCoding()
  const codex = new Proxy(coding, {
    get: (target, name): unknown =>
      name === 'details' ? async () => [as('designer', 'codex')] : Reflect.get(target, name),
  })
  const woken = { times: 0 }
  const port = withOwnWork(
    enginePort({ port: over(hermes), db, coding: codex, score }),
    { db, ingest, clock },
    () => void (woken.times += 1),
  )
  const app = awaitTurns(
    buildApp({
      config: loadConfig({ SCORE_MODE: 'fake' }),
      ...{ logger: false, db, ingest, port, clock },
    }),
    ingest,
  )
  // The server registers these with its orchestrator, which nothing here needs.
  registerRepeatingRoutes(app, { orchestrator: {} as never, db, ingest, port, clock, every: null })
  const paired = await app.inject({
    method: 'POST',
    url: '/api/session/pair',
    headers: { 'x-score-client': 'web' },
    payload: { token: app.pairing.createToken() },
  })
  const headers = {
    'x-score-client': 'web',
    cookie: paired.headers['set-cookie']!.toString().split(';')[0]!,
  }
  let keys = 0
  const send = (
    method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    payload: object = {},
    key = `k${++keys}`,
  ) => app.inject({ method, url, payload, headers: { ...headers, 'idempotency-key': key } })
  return {
    ...{ app, db, ingest, hermes, port, replies, scheduler, woken, send },
    post: (url: string, payload?: object, key?: string) => send('POST', url, payload, key),
    /** A browser that isn't paired. */
    anonymous: (url: string) =>
      app.inject({ method: 'GET', url, headers: { 'x-score-client': 'web' } }),
    get: (url: string) => app.inject({ method: 'GET', url, headers }),
    rows: (sql: string, ...args: string[]) => db.sqlite.prepare(sql).all(...args),
    async advance(ms: number) {
      await scheduler.advance(ms)
      await ingest.flushListeners()
      await ingest.drain()
    },
    async close() {
      await hermes.stop()
      await app.close()
      await ingest.close()
      db.close()
      rmSync(dir, { recursive: true, force: true })
      back.forEach((undo) => undo())
    },
  }
}
export type OwnWorkApp = Awaited<ReturnType<typeof ownWorkApp>>
