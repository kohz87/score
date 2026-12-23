import { StepResultSchema } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vitest'
import { activityParts, liveActivityDraft } from '../../src/domain/message-runs-cards.ts'
import { storeMessage } from '../../src/domain/rooms.ts'
import { keepResult, resultPreview } from '../../src/domain/step-results.ts'
import { createRoomsTestHelpers, setupRoomsTest, type RoomsTestState } from './rooms-helpers.ts'

// RT.U1-13: a step's long result is read when a person opens the step, and is in no event before.
const state = { counter: 0 } as RoomsTestState
const { get, del, create } = createRoomsTestHelpers(state)
setupRoomsTest(state)

const NOW = '2026-12-23T08:00:00.000Z'
const LONG = Array.from({ length: 900 }, (_, n) => `ok ${n + 1} feed keeps it`).join('\n')

/** A reply that is being written, with its run. */
function reply(sqlite: DatabaseSync, roomId: string, id: string) {
  storeMessage(
    sqlite,
    {
      ...{ id, roomId, author: { kind: 'agent', agentId: 'builder' }, to: [], refs: [] },
      ...{ parts: [], createdAt: NOW, streaming: true },
    },
    NOW,
  )
  sqlite
    .prepare(
      `INSERT INTO runs (id, profile, origin, status, started_at, updated_at) VALUES (?, 'builder', 'score', 'running', ?, ?)`,
    )
    .run(`run-${id}`, NOW, NOW)
  sqlite
    .prepare(
      `INSERT INTO message_runs (message_id, run_id, room_id, agent_id, chain_id, hop, turn_id, parent_message_id, input, agents, state, created_at)
       VALUES (?1, 'run-' || ?1, ?2, 'builder', ?1, 0, 'turn-' || ?1, ?1, 'x', '[]', 'active', ?3)`,
    )
    .run(id, roomId, NOW)
}

function step(sqlite: DatabaseSync, id: string, seq: number, result: string) {
  sqlite
    .prepare(
      `INSERT INTO tool_calls (run_id, seq, tool, preview, status, started_at, result_preview) VALUES (?, ?, 'terminal', 'pnpm test', 'ok', ?, ?)`,
    )
    .run(`run-${id}`, seq, NOW, resultPreview(result))
  keepResult(sqlite, `run-${id}`, seq, result)
}

const write = (apply: (sqlite: DatabaseSync) => void) =>
  state.ingest.submit({
    source: 'test',
    identity: `steps-${++state.counter}`,
    apply({ sqlite }) {
      apply(sqlite)
      return []
    },
  })

test('a long result is whole behind its step, a short one has nothing more, and it goes with its message', async () => {
  const [room, other] = [await create('steps'), await create('other')]
  await write((sqlite) => {
    reply(sqlite, room.id, 'r1')
    step(sqlite, 'r1', 101, LONG)
    step(sqlite, 'r1', 102, '3 files')
  })
  const { parts } = state.db.read((sqlite) => activityParts(sqlite, 'run-r1'))
  expect(parts).toMatchObject([
    { kind: 'tool', result: LONG.slice(0, 500), more: 101 },
    { kind: 'tool', result: '3 files' },
  ])
  expect(parts[1]).not.toHaveProperty('more')
  const url = (roomId: string, seq: number | string) =>
    `/api/rooms/${roomId}/messages/r1/steps/${seq}`
  const read = (roomId: string, seq: number | string) =>
    state.app.inject({ method: 'GET', url: url(roomId, seq), headers: state.headers })
  const found = await read(room.id, 101)
  expect(found.statusCode).toBe(200)
  const { text } = StepResultSchema.parse(found.json())
  expect(Buffer.byteLength(text)).toBeLessThanOrEqual(16 * 1024)
  expect(text.startsWith(LONG.slice(0, 8000))).toBe(true)
  expect(text).toMatch(/\[… \d+ bytes left out …\]/)
  expect(text.endsWith('ok 900 feed keeps it')).toBe(true)
  expect((await read(room.id, 102)).statusCode).toBe(404)
  expect((await read(other.id, 101)).statusCode).toBe(404)
  expect((await read(room.id, 'x')).statusCode).toBe(400)
  expect((await get(`/api/rooms/${room.id}/messages`)).body).not.toContain('ok 200 feed')
  await write((sqlite) => sqlite.exec("UPDATE messages SET streaming = 0 WHERE id = 'r1'"))
  expect((await del(`/api/rooms/${room.id}/messages/r1`)).statusCode).toBe(204)
  expect((await read(room.id, 101)).statusCode).toBe(404)
  // The step's own row takes it along.
  await write((sqlite) => sqlite.exec("DELETE FROM tool_calls WHERE run_id = 'run-r1'"))
  expect(state.db.sqlite.prepare('SELECT COUNT(*) AS n FROM tool_results').get()).toEqual({ n: 0 })
})

test('a chat of 200 steps: long results add under 2% to its events, and nothing else of them is sent', async () => {
  const room = await create('many')
  const sent = { short: 0, long: 0 }
  let kept = 0
  await write((sqlite) => {
    for (const kind of ['short', 'long'] as const)
      for (let turn = 0; turn < 10; turn++) {
        const id = `${kind}-${turn}`
        reply(sqlite, room.id, id)
        for (let seq = 1; seq <= 20; seq++) {
          // The same first 500 bytes: what was sent before there was anything more.
          step(sqlite, id, seq, kind === 'short' ? LONG.slice(0, 500) : LONG)
          sent[kind] += Buffer.byteLength(JSON.stringify(liveActivityDraft(sqlite, `run-${id}`)))
        }
      }
    kept = Number(sqlite.prepare('SELECT SUM(LENGTH(CAST(text AS BLOB))) AS n FROM tool_results').get()!.n) // prettier-ignore
  })
  if (process.env.SCORE_MEASURE) console.info({ ...sent, kept })
  expect(kept).toBeGreaterThan(200 * 16_000)
  expect(sent.long).toBeGreaterThan(sent.short)
  expect(sent.long / sent.short).toBeLessThan(1.02)
})
