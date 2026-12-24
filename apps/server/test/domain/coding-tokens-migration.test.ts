import { copyFileSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { migrate, type ScoreDb } from '../../src/db/index.ts'
import { sessionTotals } from '../../src/domain/coding-session.ts'
import { codingUseOfRuns, keepCodingTokens } from '../../src/domain/coding-tokens.ts'
import { dir, migrationDir, migrationFile, open } from '../db-helpers.ts'

// RT.U1-36: runs from before. Codex and Antigravity had stored the tokens of their session, Claude Code its dollars.

const at = (n: number) =>
  new Date(Date.parse('2026-12-20T00:00:00.000Z') + n * 60_000).toISOString()

function before(): ScoreDb {
  const file = migrationFile('coding_tokens').split('/').at(-1)!
  const folder = join(dir, 'before')
  mkdirSync(folder)
  for (const name of readdirSync(migrationDir))
    if (name.endsWith('.sql') && name < file)
      copyFileSync(join(migrationDir, name), join(folder, name))
  const db = open()
  migrate(db, folder)
  db.sqlite.exec(`
    INSERT INTO rooms (id, name, kind, members, created_at, updated_at) VALUES ('room', 'Room', 'room', '[]', '${at(0)}', '${at(0)}');
    INSERT INTO messages (id, room_id, author_kind, "to", parts, refs, streaming, created_at, updated_at)
      VALUES ('asked', 'room', 'you', '[]', '[]', '[]', 0, '${at(0)}', '${at(0)}');`)
  return db
}
let n = 0
/** A finished turn in the chat, as the old code stored it. */
function old(
  db: ScoreDb,
  runtime: string,
  session: string | null,
  [input, output, cost = null]: readonly [number, number, (number | null)?],
  speed: object | null = null,
): string {
  const id = `r${++n}`
  db.sqlite
    .prepare(
      `INSERT INTO runs (id, profile, origin, status, model, started_at, updated_at, ended_at, runtime, session_id, input_tokens,
         output_tokens, cost_usd, cost_kind) VALUES (?, 'coder', 'score', 'completed', 'm', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ...[id, at(n), at(n), at(n), runtime, session, input, output, cost],
      cost === null ? 'unknown' : 'estimated',
    )
  db.sqlite
    .prepare(
      `INSERT INTO messages (id, room_id, author_kind, author_agent_id, "to", parts, refs, streaming, created_at, updated_at, speed)
       VALUES (?, 'room', 'agent', 'coder', '[]', '[]', '[]', 0, ?, ?, ?)`,
    )
    .run(`m-${id}`, at(n), at(n), speed && JSON.stringify(speed))
  db.sqlite
    .prepare(
      `INSERT INTO message_runs (message_id, run_id, room_id, agent_id, chain_id, hop, turn_id, parent_message_id, input, agents,
         state, created_at) VALUES (?, ?, 'room', 'coder', 'asked', 0, ?, 'asked', '', '[]', 'completed', ?)`,
    )
    .run(`m-${id}`, id, `t-${id}`, at(n))
  return id
}
const runs = (db: ScoreDb, ids: string[], columns: string) =>
  ids.map((id) =>
    Object.values(db.sqlite.prepare(`SELECT ${columns} FROM runs WHERE id = ?`).get(id)!),
  )
const spent = (db: ScoreDb) =>
  db.sqlite.prepare('SELECT SUM(spent_nanos) AS nanos FROM jobs').get()!['nanos']

test('real turns of one Claude Code session: tokens stay, dollars become each turn’s, and the chat has spent the last total', () => {
  const db = before()
  const real = [
    ...[
      [58004, 2994, 0.2113188],
      [72883, 1227, 0.3084746],
      [122567, 630, 0.3793378],
    ],
  ] as [number, number, number][]
  const ids = real.map((one) => old(db, 'claude-code', 's', one))
  expect(spent(db)).toBe(899_131_200)
  migrate(db, migrationDir)
  expect(runs(db, ids, 'cost_usd').flat()).toEqual([0.2113188, 0.0971558, 0.0708632])
  expect(runs(db, ids, 'input_tokens, output_tokens')).toEqual(real.map(([i, o]) => [i, o]))
  expect(spent(db)).toBe(379_337_800)
  // The next turn goes on from there.
  const next = old(db, 'claude-code', 's', [0, 0])
  const m = { model: 'm', input: 253_954, cached: 0, cacheWrite: 0, output: 4900 }
  expect(
    keepCodingTokens(db.sqlite, next, { costUsd: 0.4, ofSession: true, counts: [m] }),
  ).toMatchObject({ costUsd: 0.0206622, counts: [{ input: 500, output: 49, cached: null }] })
})

test('a session of Claude Code that began again, a turn without a session and one without a cost keep what they had', () => {
  const db = before()
  const said = [0.5, 0.75, null, 0.25, 0.375]
  const ids = said.map((cost) => old(db, 'claude-code', 's', [100, 10, cost]))
  const alone = [0.1, 0.2].map((cost) => old(db, 'claude-code', null, [100, 10, cost]))
  migrate(db, migrationDir)
  expect(runs(db, [...ids, ...alone], 'cost_usd').flat()).toEqual([
    ...[0.5, 0.25, null, 0.25, 0.125, 0.1, 0.2],
  ])
  // The tokens since the dollars began again are those the next turn goes on from.
  expect(sessionTotals(db.sqlite, 'claude-code', 's')).toEqual({
    costUsd: 0.375,
    models: { m: { input: 200, cached: null, cacheWrite: null, output: 20 } },
  })
})

test('U36-g: old turns of Codex and Antigravity get the tokens they would have today, in Reports, in the run and in its speed', () => {
  const db = before()
  const each = [
    ...[
      [100, 10],
      [250, 30],
      [40, 5],
      [40, 5],
      [90, 9],
    ],
  ] as [number, number][]
  const speed = (output: number) => ({
    ...{ ttftMs: 5, tokensPerSecond: output / 2, outputTokens: output },
  })
  const ids = each.map((one) => old(db, 'codex', 's', one, speed(one[1])))
  const others = each.map((one) => old(db, 'antigravity', 's', one, speed(one[1])))
  const none = old(db, 'codex', 'none', [0, 0])
  migrate(db, migrationDir)
  const own = [100, 150, 40, 0, 50].map((input, i) => [input, [10, 20, 5, 0, 4][i]!])
  expect(runs(db, ids, 'input_tokens, output_tokens')).toEqual(own)
  expect(runs(db, others, 'input_tokens, output_tokens')).toEqual(own)
  const use = codingUseOfRuns(db.sqlite, [...ids, ...others, none])
  expect(use.get(none)).toBeUndefined()
  const kept = ids.map((id) => use.get(id)!.use[0]!)
  expect(kept.map(({ input, output }) => [input, output])).toEqual(own)
  expect(kept.every(({ cached }) => cached === null)).toBe(true)
  const speeds = [...ids, ...others].map((id) =>
    JSON.parse(
      String(db.sqlite.prepare('SELECT speed FROM messages WHERE id = ?').get(`m-${id}`)!['speed']),
    ),
  )
  const wanted = own.map(([, output]) => ({
    ...speed(output!),
    tokensPerSecond: output! / 2 || null,
  }))
  expect(speeds).toEqual([...wanted, ...wanted])
  expect(sessionTotals(db.sqlite, 'antigravity', 's')!.models).toEqual({
    '': { input: 90, cached: null, cacheWrite: null, output: 9 },
  })
})
