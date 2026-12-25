import { RoomSchema, StreamEventSchema, type Message } from '@score/contract'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, vi } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { messageFromRow } from '../../src/domain/rooms.ts'
import { createIngest, type Ingest } from '../../src/hub/ingest.ts'
import { FakeScheduler } from '../helpers/fake-scheduler.ts'
import { awaitTurns } from '../helpers/await-turns.ts'
import { onMentions } from '../helpers/on-mentions.ts'
import type { EnginePort, ScoreEngine } from '../../src/engines/registry.ts'
import type { OwnWork } from '../../src/engines/own-work.ts'
import { take } from '../../src/runtimes/score/tools/allowed.ts'
import type { Played } from '../helpers/scripted-lead.ts'
import { scoreTeam, type TeamOptions } from '../helpers/score-team.ts'

export type RoutingTestState = {
  dir: string
  db: ScoreDb
  ingest: Ingest
  port: EnginePort
  engine: ScoreEngine
  /** Its tasks and jobs: the port answers with these. */
  own: OwnWork
  scheduler: FakeScheduler
  app: ReturnType<typeof buildApp>
  headers: { 'x-score-client': string; cookie: string }
  roomId: string
  replies: Record<string, string>
  /** How the turns of an agent go, for one that does more than say its reply. */
  plays: Record<string, Played>
}

/** `awaited: false`: the app as it is, where nobody waits for a turn to start. */
export async function startRoutingTest({
  awaited = true,
  play,
}: { awaited?: boolean } & Pick<TeamOptions, 'play'> = {}): Promise<RoutingTestState> {
  const dir = mkdtempSync(join(tmpdir(), 'score-routing-'))
  const db = openDatabase(join(dir, 'score.db'))
  migrate(db, fileURLToPath(new URL('../../migrations/', import.meta.url)))
  const scheduler = new FakeScheduler()
  const clock = () => scheduler.now()
  const ingest = createIngest(db, { clock })
  const replies: Record<string, string> = {}
  const plays: Record<string, Played> = {}
  const { port, engine, work } = scoreTeam({
    db,
    ingest,
    scheduler,
    reply: (req) => replies[req.agentId] ?? 'The streamed reply is ready.',
    shell: (allowed) => (take(allowed), Promise.resolve({ state: 'ok', text: '3 checks passed' })),
    play: play ?? (async ({ agentId }) => plays[agentId]),
  })
  await port.start(ingest)
  const app = buildApp({
    config: loadConfig({ SCORE_MODE: 'fake' }),
    logger: false,
    db,
    ingest,
    port,
    clock,
  })
  if (awaited) awaitTurns(app, ingest)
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
  const created = await app.inject({
    method: 'POST',
    url: '/api/rooms',
    headers,
    payload: {
      name: 'routing',
      leadAgentId: 'lead',
      members: ['lead', 'builder', 'reviewer', 'designer'],
    },
  })
  const roomId = RoomSchema.parse(created.json()).id
  onMentions(db, roomId)
  return {
    dir,
    db,
    ingest,
    port,
    engine,
    own: work.own,
    scheduler,
    app,
    headers,
    roomId,
    replies,
    plays,
  }
}

export async function stopRoutingTest(state: RoutingTestState) {
  await state.port.stop()
  await state.app.close()
  await state.ingest.close()
  state.db.close()
  rmSync(state.dir, { recursive: true, force: true })
  vi.restoreAllMocks()
}

export function routingTestSuite(
  assign: (state: RoutingTestState) => void,
  current: () => RoutingTestState,
) {
  beforeEach(async () => assign(await startRoutingTest()))
  afterEach(async () => stopRoutingTest(current()))
}

export function createRoutingHelpers(current: () => RoutingTestState) {
  const post = (url: string, payload: object, key?: string) =>
    current().app.inject({
      method: 'POST',
      url,
      headers: { ...current().headers, ...(key ? { 'idempotency-key': key } : {}) },
      payload,
    })
  const send = (payload: object, key?: string) =>
    post(`/api/rooms/${current().roomId}/messages`, payload, key)
  const messages = (): Message[] =>
    current().db.read((sqlite) =>
      sqlite
        .prepare('SELECT * FROM messages WHERE room_id = ?')
        .all(current().roomId)
        .map(messageFromRow),
    )
  const events = () =>
    current()
      .db.sqlite.prepare('SELECT * FROM events ORDER BY seq')
      .all()
      .map((row) =>
        StreamEventSchema.parse({ ...row, data: JSON.parse(String(row.data)) as unknown }),
      )
  async function advance(ms: number) {
    const state = current()
    await state.scheduler.advance(ms)
    await state.ingest.flushListeners()
    await state.ingest.drain()
  }
  return { post, send, messages, events, advance }
}
