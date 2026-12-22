import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, beforeAll } from 'vitest'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { reserveMessageRun } from '../../src/domain/message-runs.ts'
import { storeMessage } from '../../src/domain/rooms.ts'
import { createIngest, type Ingest } from '../../src/hub/ingest.ts'
import { createScoreEngine, type ScoreEngineDeps } from '../../src/runtimes/score/engine.ts'
import { FakeProvider, type FakeScripts } from '../../src/runtimes/score/fake-provider.ts'
import { ModelError, type Clock, type RunTurn, type Usage } from '../../src/runtimes/score/types.ts'
import { storeProfile } from '../engines/engines-helpers.ts'

export const AT = '2026-12-22T00:00:00.000Z'
export const AGENTS = ['lead', 'builder', 'reviewer', 'designer']
export const USAGE: Usage = {
  input: 100,
  cachedInput: 0,
  cacheWrite: 0,
  output: 20,
  reasoning: 0,
  reportedUsd: null,
}

let home: string
let count = 0
const opened: { db: ScoreDb; ingest: Ingest }[] = []
const template = () => join(home, 'template.db')

/** One migrated database with four Score agents and their Direct chats; every case works on a copy of it. */
export function engineSuite(): void {
  beforeAll(() => {
    home = mkdtempSync(join(tmpdir(), 'score-engine-'))
    const db = openDatabase(join(home, 'first.db'))
    migrate(db, fileURLToPath(new URL('../../migrations/', import.meta.url)))
    for (const id of AGENTS) {
      storeProfile(db, id, 'score')
      db.sqlite
        .prepare(
          `INSERT INTO rooms (id, name, kind, lead_agent_id, members, created_at, updated_at, routing)
           VALUES (?, ?, 'direct', ?, ?, ?, ?, 'exchanges')`,
        )
        .run(`direct-${id}`, id, id, JSON.stringify([id]), AT, AT)
    }
    db.sqlite.prepare('VACUUM INTO ?').run(template())
    db.close()
  })
  afterEach(closeAll)
  afterAll(() => rmSync(home, { recursive: true, force: true }))
}
export async function closeAll(): Promise<void> {
  for (const { db, ingest } of opened.splice(0)) {
    await ingest.close()
    db.close()
  }
}

/** A copy of a database as it is on disk at this moment: what a server finds that starts after a crash. */
export function copyOf(from?: ScoreDb): { db: ScoreDb; ingest: Ingest } {
  const path = join(home, `case-${++count}.db`)
  if (from) from.sqlite.prepare('VACUUM INTO ?').run(path)
  else copyFileSync(template(), path)
  const db = openDatabase(path)
  const made = { db, ingest: createIngest(db) }
  opened.push(made)
  return made
}

export const realClock: Clock = {
  now: Date.now,
  sleep: (ms, signal) => wait(ms, undefined, { signal }),
}

/** The shortest loop there is: one call, no retry. The real one is RT.R2-4's. */
export const simpleTurn: RunTurn = async (spec, { provider, store }) => {
  const target = spec.targets[0]!
  const { entries } = await store.history(null)
  const messages = [...entries, { role: 'user' as const, text: spec.input }].map(
    ({ role, text }) => ({ role, parts: [{ kind: 'text' as const, text }] }),
  )
  const n = await store.beginCall(target)
  let text = ''
  try {
    const { model } = target
    const { effort, signal } = spec
    const request = { model, system: spec.persona, messages, tools: [], maxOutputTokens: 100 }
    for await (const event of provider(target.providerId).stream({
      ...request,
      effort,
      signal,
      replay: null,
    })) {
      if (event.kind === 'thinking') await store.think(event.text)
      else if (event.kind === 'text') {
        text += event.text
        await store.show(event.text)
      } else if (event.kind === 'finish') await store.commitStep(n, { text, usage: event.usage })
    }
    return { status: 'completed', code: null, leftOutTurns: 0 }
  } catch (error) {
    if (spec.signal.aborted) {
      await store.endCall(n, { outcome: 'cancelled', code: null })
      return { status: 'cancelled', code: null, leftOutTurns: 0 }
    }
    if (!(error instanceof ModelError)) throw error
    const outcome = error.status === null ? 'failed' : 'rejected'
    await store.endCall(n, { outcome, code: error.code })
    return { status: 'failed', code: error.code, leftOutTurns: 0 }
  }
}

export function engineOn(
  { db, ingest }: { db: ScoreDb; ingest: Ingest },
  options: Partial<ScoreEngineDeps> & { scripts?: FakeScripts } = {},
) {
  const errors: unknown[] = []
  const { scripts, ...own } = options
  const provider = new FakeProvider(scripts)
  const engine = createScoreEngine({
    db,
    ingest,
    clock: realClock,
    runTurn: simpleTurn,
    provider: () => provider,
    priceCall: ({ usage }) =>
      usage ? { kind: 'reported', usd: 0.25, priceVersion: null } : { kind: 'unknown' },
    windowOf: () => null,
    agents: () => Promise.resolve([]),
    frozen: () => null,
    onError: (error) => errors.push(error),
    ...own,
  })
  return { engine, provider, errors }
}

/** A message of the person and the agent's turn for it, as the chat makes them; answers what the dispatcher sends. */
export function turnFor(db: ScoreDb, agentId = 'builder', input = 'hello', roomId?: string) {
  const id = `you-${++count}`
  const room = roomId ?? `direct-${agentId}`
  const now = new Date().toISOString()
  return db.tx((sqlite) => {
    storeMessage(
      sqlite,
      {
        id,
        roomId: room,
        author: { kind: 'you' },
        to: [agentId],
        parts: [{ kind: 'text', text: 'hello' }],
        refs: [],
        streaming: false,
        createdAt: now,
      },
      now,
    )
    const reply = reserveMessageRun(
      sqlite,
      { parentMessageId: id, roomId: room, agentId, chainId: id, hop: 0, input, agents: [agentId] },
      now,
    )
    return { agentId, input, turnId: reply.slice('reply:'.length) }
  })
}

export type Row = Record<string, string | number | null>
export const rows = (db: ScoreDb, sql: string, ...args: string[]) =>
  db.sqlite.prepare(sql).all(...args) as Row[]
export const runRow = (db: ScoreDb, runId: string) =>
  rows(db, 'SELECT * FROM runs WHERE id = ?', runId)[0]!

/** Waits until the run has ended and gives its row. */
export async function ended(db: ScoreDb, runId: string): Promise<Row> {
  for (let i = 0; i < 4000; i++) {
    const row = runRow(db, runId)
    if (row['status'] !== 'running') return row
    await wait(2)
  }
  throw new Error('the run did not end')
}
/** The texts of the reply in the chat, notices included. */
export const chatTexts = (db: ScoreDb, runId: string): string[] => {
  const row = rows(
    db,
    'SELECT parts FROM messages WHERE id = (SELECT message_id FROM message_runs WHERE run_id = ?)',
    runId,
  )[0]
  const parts = JSON.parse(String(row?.['parts'] ?? '[]')) as { kind: string; text?: string }[]
  return parts.flatMap((part) => (part.kind === 'text' ? [part.text!] : []))
}
/** What the transcript has of the run: role and text. */
export const entriesOf = (db: ScoreDb, runId: string): [string, string][] =>
  rows(db, 'SELECT role, parts FROM score_entries WHERE run_id = ? ORDER BY seq', runId).map(
    (row) => [
      String(row['role']),
      (JSON.parse(String(row['parts'])) as { text: string }[]).map((part) => part.text).join(''),
    ],
  )
