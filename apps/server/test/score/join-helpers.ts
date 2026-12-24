import type { LightMyRequestResponse } from 'fastify'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { DatabaseSync } from 'node:sqlite'
import { afterEach } from 'vitest'
import { loadConfig, type Config } from '../../src/config.ts'
import type { StartServerOptions } from '../../src/start-server-options.ts'
import { startServer } from '../../src/start-server.ts'
import { chatTexts, rows, runRow, type Row } from './engine-helpers.ts'

// A whole server in fake mode with Score agents on it (RT.R2-12): the real parts, no network, a home that is thrown away.

export const PASSWORD = 'made-up password'
/** What a reply of `scriptFor` costs at the price below: 120 tokens in, 24 out. */
export const COST = (120 * 1 + 24 * 10) / 1_000_000
export const MODEL = 'fake-large'
export const FALLBACK = 'fake-small'
export const REPLY = 'This is a made-up reply. No model was asked.'

type Server = Awaited<ReturnType<typeof startServer>>
export type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
export interface Joined {
  home: string
  server: Server
  log: string[]
  request(
    method: Method,
    url: string,
    payload?: object,
    key?: string,
  ): Promise<LightMyRequestResponse>
  /** The same, for an answer that has to be good. */
  api<T = Record<string, unknown>>(method: Method, url: string, payload?: object): Promise<T>
}

const homes: string[] = []
const running = new Set<Server>()
afterEach(async () => {
  for (const server of running) await server.close()
  running.clear()
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
})

export function newHome(): string {
  const root = mkdtempSync(join(tmpdir(), 'score-join-'))
  homes.push(root)
  return join(root, 'home')
}
export const configFor = (home: string) =>
  loadConfig({
    SCORE_HOME: home,
    SCORE_MODE: 'fake',
    SCORE_FAKE_SPEED: '100',
    SCORE_FAKE_LOOP: 'false',
    SCORE_JOURNAL_DIR: join(home, '..', 'journal'),
  })

export async function start(
  home = newHome(),
  {
    config = configFor(home),
    ...more
  }: Pick<StartServerOptions, 'hermesCopy' | 'madeUp'> & { config?: Config } = {},
): Promise<Joined> {
  const log: string[] = []
  const server = await startServer(config, {
    ...more,
    logger: { level: 'trace', stream: { write: (line: string) => void log.push(line) } },
    listen: async (app) => void (await app.ready()),
  })
  running.add(server)
  const paired = await server.app.inject({
    method: 'POST',
    url: '/api/session/pair',
    headers: { 'x-score-client': 'web' },
    payload: { token: server.pairingToken },
  })
  const cookie = paired.headers['set-cookie']!.toString().split(';')[0]!
  const request: Joined['request'] = (method, url, payload, key) =>
    server.app.inject({
      method,
      url,
      headers: { 'x-score-client': 'web', cookie, ...(key ? { 'idempotency-key': key } : {}) },
      ...(payload === undefined ? {} : { payload }),
    })
  return {
    home,
    server,
    log,
    request,
    async api<T>(method: Method, url: string, payload?: object) {
      const response = await request(method, url, payload)
      if (response.statusCode >= 300)
        throw new Error(`${method} ${url} -> ${response.statusCode} ${response.body}`)
      return (response.body ? response.json() : null) as T
    },
  }
}
export async function stop({ server }: Joined): Promise<void> {
  running.delete(server)
  await server.close()
}

/** A provider with a price the test knows, and the agent `helper` on it. */
export async function addAgent(joined: Joined, id = 'helper', fallback = false): Promise<void> {
  const { api } = joined
  await api('POST', '/api/model-providers', {
    id: `${id}-models`,
    kind: 'openai-compatible',
    label: 'Made-up models',
    baseUrl: 'http://127.0.0.1:9/v1',
    local: true,
    pricing: 'person',
  })
  for (const model of [MODEL, FALLBACK])
    await api('PUT', `/api/model-providers/${id}-models/prices`, {
      model,
      inputUsd: 1,
      outputUsd: 10,
      cacheReadUsd: null,
      cacheWriteUsd: null,
    })
  await api('POST', '/api/score-agents', {
    id,
    name: `The ${id}`,
    role: 'Answers',
    style: { color: '#19C39A', shape: 'hexagon' },
    model: { providerId: `${id}-models`, model: MODEL },
  })
  if (fallback)
    await api('PATCH', `/api/agents/${id}/profile`, {
      fallbacks: [{ providerId: `${id}-models`, model: FALLBACK }],
    })
}

export interface Chat {
  id: string
  roomId: string
}
export const newChat = ({ api }: Joined, agentId = 'helper') =>
  api<Chat>('POST', `/api/agents/${agentId}/chats`, {})

/** Says it and answers the id of the run that replies, once there is one. */
export async function say(joined: Joined, chat: Chat, text: string): Promise<string> {
  const { message } = await joined.api<{ message: { id: string } }>(
    'POST',
    `/api/rooms/${chat.roomId}/messages`,
    { text, jobId: chat.id },
  )
  return until(
    () =>
      rows(
        joined.server.db,
        // It may be read together with others that waited (RT.U3-17).
        `SELECT t.run_id FROM message_runs t JOIN turn_messages g ON g.turn_id = t.turn_id
         WHERE g.message_id = ? AND t.run_id IS NOT NULL`,
        message.id,
      )[0]?.['run_id'] as string | undefined,
  )
}

export async function until<T>(read: () => T | undefined | null | false): Promise<T> {
  for (let i = 0; i < 2000; i++) {
    const found = read()
    if (found) return found
    await wait(5)
  }
  throw new Error('It did not happen in 10 s')
}
/** The run's row once it has ended and its reply is complete. */
export const settled = ({ server: { db } }: Joined, runId: string): Promise<Row> =>
  until(() => {
    const row = runRow(db, runId)
    const [reply] = rows(db, 'SELECT state FROM message_runs WHERE run_id = ?', runId)
    return row['status'] !== 'running' && !['pending', 'active'].includes(String(reply?.['state']))
      ? row
      : null
  })
export const shown = ({ server: { db } }: Joined, runId: string): string =>
  chatTexts(db, runId).join('')
export const calls = ({ server: { db } }: Joined, runId: string): Row[] =>
  rows(db, 'SELECT * FROM model_calls WHERE run_id = ? ORDER BY n', runId)

/** Puts the database back as it was at an earlier moment: what a crash leaves. The server is closed by then. */
export const databaseFiles = (home: string): string[] =>
  ['score.db', 'score.db-wal', 'score.db-shm']
    .map((name) => join(home, name))
    .filter((path) => existsSync(path))
/** The runs in the database of a server that is closed. */
export function runsIn(home: string): Set<string> {
  const sqlite = new DatabaseSync(join(home, 'score.db'), { readOnly: true })
  try {
    return new Set(
      sqlite
        .prepare('SELECT id FROM runs')
        .all()
        .map((row) => String(row['id'])),
    )
  } finally {
    sqlite.close()
  }
}
/**
 * Whose model call is still open, of these runs. The others are of this server's own time: fake mode's team begins to work
 * 20 ms after every start (`fake/story.ts`), and a call of it that goes on is no call that was left.
 */
export const openCallsOf = ({ server: { db } }: Joined, runs: ReadonlySet<string>): Row[] =>
  rows(db, "SELECT run_id, n FROM model_calls WHERE outcome = 'started'").filter((row) =>
    runs.has(String(row['run_id'])),
  )
export const rowsOf = ({ server: { db } }: Joined, sql: string, ...args: string[]): Row[] =>
  rows(db, sql, ...args)
