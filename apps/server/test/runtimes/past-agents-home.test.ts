import { PAST_PROGRAMS } from '@score/contract'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { loadConfig } from '../../src/config.ts'
import { createTask } from '../../src/domain/score-tasks/store.ts'
import { startServer } from '../../src/start-server.ts'
import { TRIGGER } from '../triggers/webhooks-helpers.ts'
import { FAKE_CLI } from './coding-fixtures.ts'

// RT.CC-10: the whole server on a home of an older version (made up): an agent of the past program with finished work, an
// open run, a message that waits, a chat it leads and a trigger to it.

const PAST = 'antigravity'
const LABEL = PAST_PROGRAMS[PAST]
const MODEL = 'gemini-4-argon-high'

let home: string
let server: Awaited<ReturnType<typeof startServer>>
let headers: Record<string, string>
let chat: { id: string; roomId: string }
let room: string

async function start() {
  server = await startServer(
    loadConfig({
      SCORE_HOME: join(home, 'h'),
      SCORE_MODE: 'fake',
      SCORE_FAKE_SPEED: '100',
      SCORE_FAKE_LOOP: 'false',
    }),
    { logger: false, listen: async (app) => void (await app.ready()) },
  )
  const paired = await server.app.inject({
    method: 'POST',
    url: '/api/session/pair',
    headers: { 'x-score-client': 'web' },
    payload: { token: server.pairingToken },
  })
  headers = {
    'x-score-client': 'web',
    cookie: paired.headers['set-cookie']!.toString().split(';')[0]!,
  }
}
async function ask(method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) {
  const answer = await server.app.inject({
    ...{ method, url, headers: { ...headers, 'idempotency-key': crypto.randomUUID() } },
    ...(payload && { payload }),
  })
  expect(answer.statusCode, `${method} ${url}: ${answer.body}`).toBeLessThan(300)
  return answer.body === '' ? null : answer.json()
}
function database<T>(use: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(join(home, 'h/score.db'))
  try {
    return use(db)
  } finally {
    db.close()
  }
}
const messages = async (id: string) =>
  (await ask('GET', `/api/rooms/${id}/messages?jobId=${chat.id}`)).items as {
    id: string
    streaming: boolean
    parts: { kind: string; text?: string }[]
  }[]

const kept = () => join(home, 'h/coding/gem/gemini')

type Row = Record<string, SQLInputValue>
function copy(db: DatabaseSync, table: string, where: string, over: Row) {
  const row = { ...(db.prepare(`SELECT * FROM ${table} WHERE ${where}`).get() as Row), ...over }
  const names = Object.keys(row)
  db.prepare(
    `INSERT INTO ${table} (${names.map((name) => `"${name}"`).join()}) VALUES (${names.map(() => '?').join()})`,
  ).run(...Object.values(row))
}
/** The finished run gets the old name; beside it one that Score's end cut off, and one that never began. */
function makeOld(db: DatabaseSync) {
  const now = new Date().toISOString()
  db.exec("DELETE FROM meta WHERE key = 'past_agents_removed'")
  db.prepare("UPDATE coding_agents SET runtime = ?, model = ? WHERE id = 'gem'").run(PAST, MODEL)
  db.prepare("UPDATE runs SET runtime = ?, model = ? WHERE profile = 'gem'").run(PAST, MODEL)
  db.prepare('UPDATE coding_tokens SET model = ?').run(MODEL)
  db.prepare(
    `UPDATE agents_proj SET detail = json_set(detail, '$.runtime', ?, '$.engine', NULL) WHERE id = 'gem'`,
  ).run(PAST)
  copy(db, 'runs', "profile = 'gem'", {
    ...{ id: 'open', score_turn_id: 'turn-open', status: 'running', output: null },
    ...{ ended_at: null, input_tokens: null, output_tokens: null, session_id: null },
  })
  copy(db, 'messages', "author_agent_id = 'gem'", {
    ...{ id: 'reply-open', parts: '[]', refs: '[]', streaming: 1, created_at: now },
  })
  // A turn that waits has no reply yet.
  for (const [id, state, run] of [
    ['open', 'active', 'open'],
    ['waiting', 'pending', null],
  ] as const)
    copy(db, 'message_runs', "agent_id = 'gem'", {
      ...{ message_id: `reply-${id}`, run_id: run, turn_id: `turn-${id}`, state, created_at: now },
    })
  const facts = { createdBy: 'you', origin: 'person', assignee: 'gem' } as const
  createTask(db, { ...facts, title: 'Old task', wanted: true }, now)
  const { task } = createTask(db, { ...facts, title: 'Finished task', wanted: false }, now)
  db.prepare("UPDATE score_tasks SET status = 'done', completed_at = ? WHERE id = ?").run(
    now,
    task.id,
  )
}

/** Makes the home as the version before left it: the work was done with Codex' stand-in and then given the old name. */
beforeAll(async () => {
  vi.stubEnv('SCORE_CODING_FAKE_CLI', FAKE_CLI)
  home = mkdtempSync(join(tmpdir(), 'score-old-home-'))
  mkdirSync(join(home, 'ws'))
  await start()
  await ask('POST', '/api/coding-agents', {
    ...{ id: 'gem', name: 'Gem', runtime: 'codex', workspace: join(home, 'ws') },
    ...{ permission: 'read-only', acknowledgeReads: true },
    style: { color: '#19C39A', shape: 'hexagon' },
  })
  await ask('POST', '/api/triggers', { ...TRIGGER, agentId: 'gem' })
  chat = await ask('POST', '/api/agents/gem/chats', { title: 'Old chat' })
  room = (
    await ask('POST', '/api/rooms', { name: 'old-work', members: ['gem'], leadAgentId: 'gem' })
  ).id
  await ask('POST', `/api/rooms/${chat.roomId}/messages`, { text: 'Look at it', jobId: chat.id })
  await vi.waitFor(
    async () => {
      const [reply] = await messages(chat.roomId)
      expect(reply).toMatchObject({ streaming: false })
      expect(reply!.parts.map((part) => part.kind)).toContain('tool')
    },
    { timeout: 20_000 },
  )
  await server.close()
  database((db) => {
    db.exec('BEGIN')
    makeOld(db)
    db.exec('COMMIT')
  })
  mkdirSync(join(kept(), 'log'), { recursive: true })
  writeFileSync(join(kept(), 'log/cli.log'), 'old')
  await start()
}, 60_000)
afterAll(async () => {
  await server.close()
  rmSync(home, { recursive: true, force: true })
  vi.unstubAllEnvs()
})

const agentIds = async () =>
  ((await ask('GET', '/api/agents')).items as { id: string }[]).map(({ id }) => id)
const said = async () => (await ask('GET', '/api/past-agents')).news as string | null

test('the agent is gone, whatever it had to do has ended, and nobody else has its work', async () => {
  expect(await agentIds()).not.toContain('gem')
  expect((await ask('GET', '/api/coding-agents')).items).toEqual([])
  expect(existsSync(join(home, 'h/coding/gem'))).toBe(false)
  // The folder it worked in is the person's.
  expect(existsSync(join(home, 'ws'))).toBe(true)
  database((db) => {
    expect(db.prepare("SELECT status FROM runs WHERE id = 'open'").get()).toEqual({
      status: 'interrupted',
    })
    const open = `SELECT count(*) AS n FROM message_runs WHERE agent_id = 'gem' AND state IN ('pending', 'active')`
    expect(db.prepare(open).get()).toEqual({ n: 0 })
    expect(db.prepare('SELECT lead_agent_id AS lead FROM rooms WHERE id = ?').get(room)).toEqual({
      lead: null,
    })
    expect(
      db.prepare("SELECT status, assignee, note FROM score_tasks WHERE title = 'Old task'").get(),
    ).toEqual({ status: 'blocked', assignee: 'gem', note: 'This agent was removed.' })
  })
  const [trigger] = (await ask('GET', '/api/triggers')).items
  expect(trigger).toMatchObject({ agentId: 'gem', problem: 'The agent of this trigger is gone.' })
})

test('its chat keeps the messages and their steps, and the replies that were cut off are no longer live', async () => {
  const all = await messages(chat.roomId)
  expect(all.map(({ streaming }) => streaming)).not.toContain(true)
  const old = all.find((message) => message.parts.some((part) => part.kind === 'tool'))
  expect(old!.parts.filter((part) => part.kind === 'tool').length).toBeGreaterThan(1)
  const removed = (await ask('GET', '/api/removed-chats')).items
  expect(JSON.stringify(removed)).toContain(chat.id)
})

test('Reports counts its past work under the old program', async () => {
  const report = await ask('GET', '/api/reports?range=today&tz=UTC')
  expect(report.codingAgents.rows).toEqual([
    expect.objectContaining({ agentId: 'gem', runtime: PAST, tokensIn: 2400, tokensOut: 150 }),
  ])
  const today = new Date().toISOString().slice(0, 10)
  const journey = await ask('GET', `/api/reports/journey?from=${today}&to=${today}&tz=UTC`)
  expect(journey.agents.find(({ id }: { id: string }) => id === 'gem').events).toEqual([
    expect.objectContaining({ kind: 'task_done', label: 'Finished task' }),
  ])
  // Where it did nothing it isn't listed as one who did nothing.
  const before = await ask('GET', '/api/reports/journey?from=2026-01-05&to=2026-01-05&tz=UTC')
  expect(before.agents.map(({ id }: { id: string }) => id)).not.toContain('gem')
})

test('it is told once: until somebody has read it, also after another start', async () => {
  const line = `${LABEL} is no longer part of Score. Gem was removed; its chats are kept.`
  expect(await said()).toBe(line)
  await server.close()
  await start()
  expect(await said()).toBe(line)
  expect(await ask('DELETE', '/api/past-agents')).toBeNull()
  expect(await said()).toBeNull()
  await server.close()
  await start()
  expect(await said()).toBeNull()
  expect(await agentIds()).not.toContain('gem')
}, 60_000)
