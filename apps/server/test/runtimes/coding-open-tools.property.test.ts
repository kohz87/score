import fc from 'fast-check'
import { expect, test } from 'vitest'
import { attachRunMessage } from '../../src/domain/message-runs-turns.ts'
import { messageFromRow } from '../../src/domain/rooms.ts'
import { TOOL_CUT } from '../../src/domain/open-tools.ts'
import { CliLocator } from '../../src/runtimes/coding/cli.ts'
import { CodingRuntime } from '../../src/runtimes/coding/service.ts'
import {
  eventObservation,
  newTranslation,
  runningObservation,
  terminalObservation,
} from '../../src/runtimes/coding/translate.ts'
import type { CodingEvent } from '../../src/runtimes/coding/types.ts'
import { defaultRootPolicy } from '../../src/workspace/policy.ts'
import '../helpers/fast-check-seed.ts'
import { copyOf, engineSuite, rows, turnFor } from '../score/engine-helpers.ts'
import { FAKE_CLI } from './coding-fixtures.ts'

// RT.R3-12: a coding program that is stopped, fails or dies never says how its open tool calls ended. Seen on 24 Dec 2026: they
// stayed "running" in the database for good.

engineSuite()
const NOW = '2026-12-24T00:00:00.000Z'
const ENDS = ['completed', 'failed', 'cancelled', 'interrupted'] as const
type End = (typeof ENDS)[number]

const calls = fc.array(fc.constantFrom('ok', 'error', 'open'), { maxLength: 6 })
const start = (id: number): CodingEvent => ({
  ...{ kind: 'tool_start', callId: `c${id}`, tool: 'Bash', preview: `step ${id}` },
})
const end = (id: number, ok: boolean): CodingEvent => ({
  ...{ kind: 'tool_end', callId: `c${id}`, ok, preview: `result ${id}` },
})

/** A run with these calls, all begun before the first one ends. */
async function drive(made: ReturnType<typeof copyOf>, told: string[], runId = 'cr_1') {
  const { db, ingest } = made
  const { turnId } = turnFor(db)
  db.sqlite
    .prepare(
      `INSERT INTO runs (id, profile, origin, runtime, status, started_at, updated_at)
       VALUES (?, 'builder', 'score', 'claude-code', 'queued', ?, ?)`,
    )
    .run(runId, NOW, NOW)
  db.tx((sqlite) => attachRunMessage(sqlite, turnId, runId, NOW))
  const translation = newTranslation(runId, 'builder', null)
  await ingest.submit(runningObservation(translation))
  const events = [
    ...told.map((_, id) => start(id)),
    ...told.flatMap((how, id) => (how === 'open' ? [] : [end(id, how === 'ok')])),
  ]
  for (const [index, event] of events.entries())
    await ingest.submit(eventObservation(translation, event, index))
  return translation
}
const toolsOf = ({ db }: ReturnType<typeof copyOf>) =>
  rows(db, 'SELECT status, result_preview AS words, ended_at FROM tool_calls ORDER BY run_id, seq')
const expected = (how: string, id: number, status: End) =>
  how !== 'open'
    ? { status: how, words: `result ${id}` }
    : status === 'completed'
      ? { status: 'ok', words: null }
      : { status: 'error', words: TOOL_CUT[status] }

test('NEW R3-12j: however a run ends, none of its tool calls stays "running", and one that had ended keeps its result', async () => {
  await fc.assert(
    fc.asyncProperty(calls, fc.constantFrom(...ENDS), async (told, status) => {
      const made = copyOf()
      const translation = await drive(made, told)
      await made.ingest.submit(terminalObservation(translation, { status, costKind: 'unknown' }))
      const all = toolsOf(made)
      expect(all.map(({ status, words }) => ({ status, words }))).toEqual(
        told.map((how, id) => expected(how, id, status)),
      )
      expect(all.every((row) => row['ended_at'] !== null)).toBe(true)
      // The reply that stays in the chat says the same.
      const [reply] = rows(
        made.db,
        "SELECT * FROM messages WHERE id = (SELECT message_id FROM message_runs WHERE run_id = 'cr_1')",
      )
      const steps = messageFromRow(reply).parts.filter((part) => part.kind === 'tool')
      expect(steps.map((part) => part.status)).toEqual(all.map((row) => row['status']))
    }),
    { numRuns: 30 },
  )
}, 60_000)

test('NEW R3-12k: a start ends what earlier runs left open, once, and a crash in the middle of a run too', async () => {
  await fc.assert(
    fc.asyncProperty(calls, fc.constantFrom(...ENDS, null), async (told, was) => {
      const first = copyOf()
      await drive(first, told)
      // As Score left it before, and as `reset-history` does. Null: it crashed.
      if (was) first.db.sqlite.prepare('UPDATE runs SET status = ?, ended_at = ?').run(was, NOW)
      const made = copyOf(first.db)
      const runtime = new CodingRuntime({
        ...made,
        locator: new CliLocator({ fakeCli: FAKE_CLI }),
        home: '/nowhere',
        policy: defaultRootPolicy(['/nowhere']),
      })
      await runtime.recover()
      const all = toolsOf(made)
      expect(all.map(({ status, words }) => ({ status, words }))).toEqual(
        told.map((how, id) => expected(how, id, was ?? 'interrupted')),
      )
      if (was)
        for (const [id, how] of told.entries())
          if (how === 'open') expect(all[id]!['ended_at']).toBe(NOW)
      await runtime.recover()
      expect(toolsOf(made)).toEqual(all)
      await runtime.close()
    }),
    { numRuns: 30 },
  )
}, 60_000)
