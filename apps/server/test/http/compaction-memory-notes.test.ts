import { AgentMemorySchema, RoomSchema, StreamEventSchema } from '@score/contract'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { markStrangers } from '../../src/domain/connector-sign-in/strangers.ts'
import { defaultJobId } from '../../src/domain/job-sessions.ts'
import { compactingSessions } from '../../src/domain/room-rewinding.ts'
import { createIngest, type Ingest } from '../../src/hub/ingest.ts'
import { parseNote } from '../../src/knowledge/note.ts'
import { KnowledgeVault } from '../../src/knowledge/vault.ts'
import { FakeScheduler } from '../helpers/fake-scheduler.ts'
import type { EnginePort } from '../../src/engines/registry.ts'
import { madeUpSessions } from '../helpers/made-up-sessions.ts'
import { scoreTeam } from '../helpers/score-team.ts'

// PLAN 8.2: a compaction's summary becomes a memory note in a real (temporary) vault.
let dir: string
let db: ScoreDb
let ingest: Ingest
let port: EnginePort
let vault: KnowledgeVault
let app: ReturnType<typeof buildApp>
let headers: { 'x-score-client': string; cookie: string }
const scheduler = new FakeScheduler()

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'score-memory-'))
  db = openDatabase(join(dir, 'score.db'))
  migrate(db, fileURLToPath(new URL('../../migrations/', import.meta.url)))
  const clock = () => Date.UTC(2026, 9, 16, 2, 0, 0)
  ingest = createIngest(db, { clock })
  const team = scoreTeam({ db, ingest, scheduler })
  port = team.port
  madeUpSessions(team.engine)
  vault = new KnowledgeVault({
    vault: join(dir, 'vault'),
    db,
    emit: () => undefined,
    watch: false,
    stateDir: join(dir, 'state'),
  })
  await vault.start()
  app = buildApp({
    config: loadConfig({ SCORE_MODE: 'fake' }),
    logger: false,
    db,
    ingest,
    port,
    clock,
    knowledge: vault,
  })
  const paired = await app.inject({
    method: 'POST',
    url: '/api/session/pair',
    headers: { 'x-score-client': 'web' },
    payload: { token: app.pairing.createToken() },
  })
  headers = {
    'x-score-client': 'web',
    cookie: paired.headers['set-cookie']!.toString().split(';')[0]!,
  }
})
afterEach(async () => {
  vi.restoreAllMocks()
  compactingSessions.clear()
  await port.stop()
  await app.close()
  await vault.close()
  await ingest.close()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const send = (method: 'POST' | 'PUT', url: string, payload: object) =>
  app.inject({ method, url, headers, payload })
async function room(name = 'launch') {
  const response = await send('POST', '/api/rooms', {
    name,
    leadAgentId: 'lead',
    members: ['lead', 'builder'],
  })
  if (response.statusCode !== 200) throw new Error(response.body)
  return RoomSchema.parse(response.json())
}
const compacted = () =>
  db.sqlite
    .prepare("SELECT seq, ts, type, data FROM events WHERE type = 'session.compacted' ORDER BY seq")
    .all()
    .map((row) =>
      StreamEventSchema.parse({ ...row, data: JSON.parse(String(row.data)) as unknown }),
    )
async function compact(roomId: string, agent = 'builder') {
  const before = compacted().length
  const accepted = await send(
    'POST',
    `/api/agents/${agent}/sessions/score-${roomId}-${agent}/compact`,
    {},
  )
  expect(accepted.statusCode).toBe(202)
  await vi.waitFor(() => expect(compacted()).toHaveLength(before + 1), { timeout: 3000 })
  return compacted().at(-1)!.data as {
    status: string
    memoryNote: string | null
    memoryHeld?: boolean
  }
}

/** Without the two notes that every member of the team begins with. */
const summaries = async () =>
  (await vault.tree()).notes
    .map(({ path }) => path)
    .filter((path) => path.startsWith('Memory/') && !/\/About (you|its work)\.md$/.test(path))

test('compacting a room saves the summary as a dated memory note and reports its path', async () => {
  const r = await room()
  const event = await compact(r.id)
  expect(event).toMatchObject({
    status: 'compacted',
    memoryNote: 'Memory/builder/Chat summaries/2026-10-16 launch.md',
  })
  const note = parseNote(readFileSync(join(dir, 'vault', event.memoryNote!), 'utf8'))
  expect(note.frontmatter).toMatchObject({
    agent: 'builder',
    room: '#launch',
    session: `score-${r.id}-builder`,
    source: 'compaction',
  })
  expect(note.body).toContain('## Goal')
  // The agent finds it by its name.
  const look = db.read((sqlite) => vault.memoryOf(sqlite, 'builder'))!
  // Not among the notes that every prompt has.
  expect(look.always).not.toContain('## Goal')
  expect(look.list).toContain('- Chat summaries/2026-10-16 launch')
})

test('the setting turns memory notes off, and a compaction then writes nothing', async () => {
  expect(
    (
      (await app.inject({ method: 'GET', url: '/api/knowledge', headers })).json() as {
        memoryNotes: boolean
      }
    ).memoryNotes,
  ).toBe(true)
  const off = await send('PUT', '/api/knowledge/settings', { memoryNotes: false })
  expect(off.json()).toMatchObject({ memoryNotes: false, agentAccess: true })
  const r = await room()
  expect(await compact(r.id)).toMatchObject({ status: 'compacted', memoryNote: null })
  expect(await summaries()).toEqual([])
  expect((await send('PUT', '/api/knowledge/settings', {})).statusCode).toBe(400)
})

test('a vault that refuses the note does not break the compaction', async () => {
  const r = await room()
  vi.spyOn(vault, 'writeNote').mockRejectedValue(new Error('disk full'))
  expect(await compact(r.id)).toMatchObject({ status: 'compacted', memoryNote: null })
})

/** Words of strangers reach the room's job, as a signed-in connector's tool notes it. */
const strangersIn = (roomId: string) =>
  db.tx((sqlite) => markStrangers(sqlite, { kind: 'job', id: defaultJobId(sqlite, roomId)! }))

test('a chat that words of strangers reached is compacted as ever, and leaves no memory note', async () => {
  const [mail, plain] = [await room('mail'), await room('plain')]
  strangersIn(mail.id)
  const event = await compact(mail.id)
  expect(event).toMatchObject({ status: 'compacted', memoryNote: null, memoryHeld: true })
  expect(await summaries()).toEqual([])
  const other = await compact(plain.id)
  expect(other.memoryNote).toBe('Memory/builder/Chat summaries/2026-10-16 plain.md')
  expect(other).not.toHaveProperty('memoryHeld')
})

/** A summary made in the middle of a turn, as the loop of a Score agent stores and tells it. */
async function summaryInTurn(r: { id: string }, tool?: string) {
  const [agentId, sessionId, runId] = ['builder', `score-${r.id}-builder`, 'sr_1']
  const sqlite = db.sqlite
  const at = '2026-10-16T02:00:00.000Z'
  sqlite
    .prepare(
      `INSERT INTO score_sessions (agent_id, session_id, room_id, job_id, created_at)
       SELECT ?, ?, room_id, id, ? FROM jobs WHERE room_id = ? AND is_default = 1`,
    )
    .run(agentId, sessionId, at, r.id)
  sqlite
    .prepare(
      `INSERT INTO runs (id, profile, origin, session_id, status, started_at, updated_at, runtime)
       VALUES (?, ?, 'score', ?, 'running', ?, ?, 'score')`,
    )
    .run(runId, agentId, sessionId, at, at)
  if (tool)
    sqlite
      .prepare(
        `INSERT INTO tool_calls (run_id, seq, tool, status, started_at) VALUES (?, 1, ?, 'ok', ?)`,
      )
      .run(runId, tool, at)
  const entry = sqlite.prepare(
    `INSERT INTO score_entries (agent_id, session_id, seq, run_id, turn_id, role, parts, covers_to, created_at)
     VALUES (?, ?, ?, ?, 't', ?, ?, ?, ?)`,
  )
  const text = (value: string) => JSON.stringify([{ kind: 'text', text: value }])
  entry.run(agentId, sessionId, 1, runId, 'user', text('hello'), null, at)
  entry.run(agentId, sessionId, 2, runId, 'summary', text('## Goal of the turn'), 1, at)
  const size = { messages: 2, tokens: 10 }
  const told = (covers: number) =>
    ingest.submit({
      ...{ source: 'score:builder', identity: `${runId}:${covers}` },
      apply: () => [
        {
          type: 'session.compacted',
          data: {
            ...{ commandId: `score:${runId}:${covers}`, agentId, sessionId, roomId: r.id },
            ...{ status: 'compacted', reason: null, keepRecent: 2, before: size, after: size },
            memoryNote: null,
          },
        },
      ],
    })
  await told(1)
  // No such summary: nothing to write.
  await told(7)
  await ingest.flushListeners()
}

test('the summary that a Score agent makes in the middle of a turn becomes one note too', async () => {
  await summaryInTurn(await room())
  const path = 'Memory/builder/Chat summaries/2026-10-16 launch'
  expect(readFileSync(join(dir, 'vault', `${path}.md`), 'utf8')).toContain('## Goal of the turn')
  expect(JSON.stringify(await vault.tree())).not.toContain('launch (2)')
})

test('nor does such a summary become one where words of strangers were read', async () => {
  const r = await room()
  strangersIn(r.id)
  await summaryInTurn(r)
  expect(compacted()).toHaveLength(2)
  expect(await summaries()).toEqual([])
})

test('after the web was read the summary waits for the person, and becomes a note when they take it', async () => {
  const r = await room('web')
  await summaryInTurn(r, 'web_fetch')
  expect(await summaries()).toEqual([])
  const look = async () => {
    const response = await app.inject({ method: 'GET', url: folder, headers })
    return AgentMemorySchema.parse(response.json())
  }
  const folder = '/api/agents/builder/memory-folder'
  const { suggestions } = await look()
  expect(suggestions).toMatchObject([{ kind: 'summary', note: 'Chat summaries/2026-10-16 web' }])
  const url = `${folder}/suggestions/${suggestions[0]!.id}`
  expect((await send('POST', url, { accept: true })).statusCode).toBe(200)
  expect(await summaries()).toEqual(['Memory/builder/Chat summaries/2026-10-16 web.md'])
  expect((await look()).suggestions).toEqual([])
  // The button "Compact" says it too.
  expect(await compact(r.id)).toMatchObject({ memorySuggested: true, memoryNote: null })
})
