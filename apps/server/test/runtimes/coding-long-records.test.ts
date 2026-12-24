import fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import { createCodexParser } from '../../src/runtimes/coding/codex-parser.ts'
import { MAX_CHUNK_BYTES } from '../../src/runtimes/coding/coding-socket-types.ts'
import { infoOf } from '../../src/runtimes/coding/outcome-info.ts'
import type { Attempt } from '../../src/runtimes/coding/service-types.ts'
import { connect, finishCleanly, setup, setupSocketTestLifecycle } from './coding-socket-helpers.ts'

setupSocketTestLifecycle()

// NEW CC-7: a Codex run was stopped, and its answer thrown away, because one command had printed much.

/** What Codex keeps of a command's output (`DEFAULT_OUTPUT_BYTES_CAP`). */
const CODEX_KEEPS = 1024 * 1024

test('a command that printed as much as Codex sends, in the worst writing, doesn’t end the run', async () => {
  const { server } = await setup()
  const { sup, session, records } = await connect(server)
  const item = { id: 'item_1', type: 'command_execution', command: 'cat big', exit_code: 0 }
  // JSON writes a control character with six.
  const printed = String.fromCharCode(1).repeat(CODEX_KEEPS)
  const lines = [
    { type: 'thread.started', thread_id: 't-1' },
    { type: 'item.completed', item: { ...item, status: 'completed', aggregated_output: printed } },
    { type: 'item.completed', item: { id: 'item_2', type: 'agent_message', text: 'Done.' } },
    { type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } },
  ].map((line) => `${JSON.stringify(line)}\n`)
  expect(lines[1]!.length).toBeGreaterThan(6 * CODEX_KEEPS)
  const all = Buffer.from(lines.join(''))
  let seq = 0
  for (let at = 0; at < all.length; at += MAX_CHUNK_BYTES)
    sup.out('stdout', ++seq, all.subarray(at, at + MAX_CHUNK_BYTES))
  await vi.waitFor(() => expect(records).toHaveLength(4), { timeout: 20_000 })
  const outcome = await finishCleanly(sup, session, seq)
  expect(outcome).toMatchObject({ eligible: true, droppedRecords: 0, reasons: [] })
  await vi.waitFor(() => expect(server.bufferedBytes).toBe(0))
  const parser = createCodexParser()
  const events = records.flatMap((line) => parser.parse(line))
  expect(parser.lossReason?.() ?? null).toBeNull()
  expect(events.at(-1)).toMatchObject({
    kind: 'result',
    verdict: { eligible: true, reply: 'Done.' },
  })
}, 40_000)

test('however a stream is cut into pieces, its lines are the same and nothing stays charged', async () => {
  const { server } = await setup()
  let run = 0
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.string({ unit: 'grapheme', maxLength: 12 }), { maxLength: 8 }),
      fc.array(fc.integer({ min: 1, max: 9 }), { minLength: 1, maxLength: 12 }),
      async (texts, cuts) => {
        const lines = texts.map((text) => text.replaceAll('\n', ' '))
        const { sup, session, records } = await connect(server, `P${++run}`)
        const all = Buffer.from(lines.map((line) => `${line}\n`).join(''))
        let seq = 0
        for (let at = 0; at < all.length;) {
          const size = cuts[seq % cuts.length]!
          sup.out('stdout', ++seq, all.subarray(at, at + size))
          at += size
        }
        const outcome = await finishCleanly(sup, session, seq)
        expect(records).toEqual(lines)
        expect(outcome).toMatchObject({ eligible: true, droppedRecords: 0 })
        expect(server.bufferedBytes).toBe(0)
      },
    ),
    { numRuns: 60 },
  )
}, 40_000)

test('a run that wrote more than Score takes in says so in plain words, without codes', () => {
  const told = (reasons: string[]) =>
    infoOf({
      outcome: { complete: false, reasons } as unknown as Attempt,
      ...{ result: undefined, verdict: undefined, text: '', stderr: '' },
      ...{ label: 'Codex', costKind: 'subscription' as never },
    }).error
  const help =
    'Ask Codex to write long output to a file and to show only a part of it, then try again.'
  expect(told(['record-too-large', 'dropped-record', 'stop-cause:record-too-large'])).toBe(
    `Score stopped this run: one step of it was larger than 16 MB. ${help}`,
  )
  expect(told(['run-cap'])).toBe(
    `Score stopped this run: its steps came to more than 64 MB. ${help}`,
  )
  expect(told(['socket-loss'])).toContain('couldn’t keep a complete record')
})
