import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { deserialize } from 'node:v8'
import { gunzipSync } from 'node:zlib'
import { afterEach } from 'vitest'
import { loadConfig } from '../../src/config.ts'
import { startServer } from '../../src/start-server.ts'

// Fake mode as a whole server, over its routes, for the tests of its team (RT.R7-8).

const homes: string[] = []
const servers = new Set<{ close(): Promise<void> }>()
afterEach(async () => {
  for (const server of servers) await server.close()
  servers.clear()
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
})

export function newHome(): string {
  const dir = mkdtempSync(join(tmpdir(), 'score-fake-team-'))
  homes.push(dir)
  return join(dir, 'home')
}

/**
 * The data folder of a fake start with the samples, recorded with v2 at 9e5fbaf7, when the team still ran on the made-up Hermes.
 * The person had added an agent (Helper), a room, chats, a file, a board, a task and a repeating job, all called "My own …".
 * Left out are the event log, the paired browser and the sealing key.
 */
export function oldHome(): string {
  const home = newHome()
  const packed = readFileSync(new URL('../fixtures/fake/home-of-v2.bin.gz', import.meta.url))
  const files = deserialize(gunzipSync(packed)) as Record<string, Uint8Array>
  for (const [name, bytes] of Object.entries(files)) {
    mkdirSync(dirname(join(home, name)), { recursive: true, mode: 0o700 })
    // The journal says where the home is; elsewhere it would count as a copy, in which nothing may run.
    const text = name.endsWith('.json') && Buffer.from(bytes).toString().replaceAll('{HOME}', home)
    writeFileSync(join(home, name), text || bytes, { mode: 0o600 })
  }
  return home
}

export type Row = Record<string, unknown>
export function rowsIn(home: string, sql: string): Row[] {
  const db = new DatabaseSync(join(home, 'score.db'), { readOnly: true })
  try {
    return db
      .prepare(sql)
      .all()
      .map((row) => ({ ...row }))
  } finally {
    db.close()
  }
}

export async function startFake(home: string, env: Record<string, string> = {}) {
  const config = loadConfig({
    ...{ SCORE_HOME: home, SCORE_MODE: 'fake', SCORE_FAKE_SPEED: '100', SCORE_FAKE_LOOP: 'false' },
    ...env,
  })
  const server = await startServer(config, {
    logger: false,
    listen: async (app) => void (await app.ready()),
  })
  servers.add(server)
  const paired = await server.app.inject({
    ...{ method: 'POST', url: '/api/session/pair', headers: { 'x-score-client': 'web' } },
    payload: { token: server.pairingToken },
  })
  const cookie = paired.headers['set-cookie']!.toString().split(';')[0]!
  const headers = { 'x-score-client': 'web', cookie }
  const send = (method: 'GET' | 'POST', url: string, payload?: object) =>
    server.app.inject({ method, url, headers, ...(payload && { payload }) })
  async function api<T>(method: 'GET' | 'POST', url: string, payload?: object): Promise<T> {
    const answer = await send(method, url, payload)
    if (answer.statusCode >= 300) throw new Error(`${url}: ${answer.statusCode} ${answer.body}`)
    return answer.json<T>()
  }
  const rows = (sql: string, ...args: string[]): Row[] =>
    server.db.sqlite
      .prepare(sql)
      .all(...args)
      .map((row) => ({ ...row }))
  return {
    ...{ server, send, api, rows },
    async stop() {
      servers.delete(server)
      await server.close()
    },
  }
}
export type Fake = Awaited<ReturnType<typeof startFake>>

/** Sends it and waits for the answer of whoever it is for. */
export async function talk({ api, rows }: Fake, roomId: string, text: string, to: string[] = []) {
  const { message } = await api<{ message: { id: string } }>(
    'POST',
    `/api/rooms/${roomId}/messages`,
    { text, to },
  )
  for (let n = 0; n < 400; n++) {
    const [run] = rows(
      `SELECT r.id, r.status, r.runtime FROM message_runs m JOIN runs r ON r.id = m.run_id
       WHERE m.parent_message_id = ? AND r.ended_at IS NOT NULL`,
      message.id,
    )
    if (run) return run
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error(`Nobody answered “${text}”`)
}
