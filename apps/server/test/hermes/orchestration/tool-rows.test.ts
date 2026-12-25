import { afterEach, expect, test } from 'vitest'
import { translateRunEvent } from '../../../src/hermes/live/translate.ts'
import {
  agent,
  definition,
  edge,
  end,
  runIdOf,
  start,
  type Harness,
} from '../../workflows/wf-harness.ts'
import { hermesHarness, type HermesHarness } from './hermes-harness.ts'

let h: HermesHarness
afterEach(async () => {
  await h?.close()
  h = undefined as never
})
const wf = () => h as unknown as Harness
const stored = (id: string) =>
  h!.rows<{ stored_bytes: number; reserve_bytes: number }>(
    'SELECT stored_bytes, reserve_bytes FROM orchestrations WHERE id = ?',
    id,
  )[0]!

// round 2 (M): the actual translator charges what a tool completion retains
test('through the live translator, tool starts and completions with multibyte previews are charged for what they retain', async () => {
  h = await hermesHarness()
  const id = await start(
    wf(),
    definition([agent('a', { instruction: '[fake:hold] A' }), end()], [edge('a', 'done')]),
  )
  await h.until(() => runIdOf(wf(), id, 'a') !== undefined)
  await h.settle(1500)
  const runId = runIdOf(wf(), id, 'a')!
  h.db.sqlite.prepare('UPDATE runs SET credential_generation = 1 WHERE id = ?').run(runId)
  const before = stored(id).stored_bytes
  const context = { profile: 'builder', runId, credentialGeneration: 1 }
  for (let i = 0; i < 20; i++) {
    const at = 1_791_290_877 + i
    await h.ingest.submit(
      translateRunEvent(
        context,
        {
          event: 'tool.started',
          run_id: runId,
          seq: 10 + 2 * i,
          timestamp: at,
          tool: 'terminal',
          preview: '日'.repeat(1500),
        },
        { unknownEvents: 0 },
      ),
    )
    await h.ingest.submit(
      translateRunEvent(
        context,
        {
          event: 'tool.completed',
          run_id: runId,
          seq: 11 + 2 * i,
          timestamp: at + 0.5,
          tool: 'terminal',
          duration: 0.1,
          error: false,
          preview: '日'.repeat(1500),
        },
        { unknownEvents: 0 },
      ),
    )
  }
  const retained = h.rows<{ n: number }>(
    "SELECT COALESCE(SUM(LENGTH(CAST(preview AS BLOB)) + LENGTH(CAST(COALESCE(result_preview, '') AS BLOB))), 0) AS n FROM tool_calls WHERE run_id = ?",
    runId,
  )[0]!.n
  expect(retained).toBeGreaterThan(20 * 2000)
  expect(stored(id).stored_bytes - before).toBeGreaterThanOrEqual(retained)
})
