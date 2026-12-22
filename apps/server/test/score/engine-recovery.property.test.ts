import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import type { RunTurn, TurnStore } from '../../src/runtimes/score/types.ts'
import { storeRun } from '../engines/engines-helpers.ts'
import {
  chatTexts,
  closeAll,
  copyOf,
  ended,
  engineOn,
  engineSuite,
  entriesOf,
  rows,
  runRow,
  simpleTurn,
  turnFor,
  USAGE,
} from './engine-helpers.ts'

engineSuite()

const RESTARTED = 'Score restarted while I was answering.'
const text = fc
  .array(fc.constantFrom('one ', 'two', ' three ', 'four, ', '\n'), { minLength: 1, maxLength: 6 })
  .map((words) => words.join(''))
const piece = fc.oneof(
  text.map((text): FakeStep => ({ event: { kind: 'text', text } })),
  text.map((text): FakeStep => ({ event: { kind: 'thinking', text } })),
)
const last = fc.constantFrom<FakeStep>(
  { event: { kind: 'finish', reason: 'stop', calls: [], usage: USAGE, state: null } },
  { event: { kind: 'finish', reason: 'stop', calls: [], usage: null, state: null } },
  { cut: true },
  { fail: 'overloaded' },
)
const everything = (db: Parameters<typeof rows>[0]) =>
  ['runs', 'model_calls', 'score_entries', 'score_sessions', 'messages', 'message_runs'].map(
    (table) => rows(db, `SELECT * FROM ${table}`),
  )

test('13 #6, #29: a crash before, during or after any store call leaves nothing open', async () => {
  const seen = { interrupted: 0, committed: 0, partial: 0 }
  await fc.assert(
    fc.asyncProperty(
      fc.array(piece, { maxLength: 6 }),
      last,
      fc.nat(),
      fc.constantFrom('before', 'during', 'after'),
      fc.boolean(),
      async (pieces, end, random, when, newProcess) => {
        // The turn's store calls: history, beginCall, one per piece, and the end of the call.
        const at = random % (pieces.length + 3)
        const made = copyOf()
        const { db } = made
        let crashed: ReturnType<typeof copyOf> | undefined
        let calls = 0
        const crash = () => (crashed ??= copyOf(db))
        /** The loop's store, with a copy of the disk taken at the chosen call. */
        const watched = (store: TurnStore): TurnStore =>
          new Proxy(store, {
            get(target, name: keyof TurnStore) {
              const method = target[name] as (...args: unknown[]) => Promise<unknown>
              return async (...args: unknown[]) => {
                const here = calls++ === at
                if (here && when === 'before') crash()
                const result = method.apply(target, args)
                if (here && when === 'during') crash()
                const answer = await result
                if (here && when === 'after') crash()
                return answer
              }
            },
          })
        const runTurn: RunTurn = (spec, parts) =>
          simpleTurn(spec, { ...parts, store: watched(parts.store) })
        const scripts = () => {
          // 13 #29: the call has its row before the provider hears of it.
          expect(rows(db, "SELECT 1 FROM model_calls WHERE outcome = 'started'")).toHaveLength(1)
          return [...pieces, end]
        }
        const { engine, errors } = engineOn(made, { runTurn, scripts })
        const earlier = await engine.startRun(turnFor(db, 'lead'))
        await ended(db, earlier.runId)
        calls = 0
        crashed = undefined
        const { runId } = await engine.startRun(turnFor(db))
        await ended(db, runId)
        expect(errors).toEqual([])

        const after = crashed ?? copyOf(db)
        // A new process can't open the text that was held back.
        if (newProcess)
          after.db.sqlite.exec(
            "UPDATE message_runs SET pending = 'AAAA' || pending WHERE pending != ''",
          )
        const finished = rows(after.db, "SELECT * FROM runs WHERE status != 'running'")
        const restarted = engineOn(after)
        await restarted.engine.recover()
        const row = runRow(after.db, runId)
        expect(row['status']).not.toBe('running')
        for (const run of finished) expect(runRow(after.db, String(run['id']))).toEqual(run)
        expect(rows(after.db, "SELECT 1 FROM model_calls WHERE outcome = 'started'")).toEqual([])
        expect(rows(after.db, 'SELECT 1 FROM messages WHERE streaming = 1')).toEqual([])
        expect(rows(after.db, "SELECT 1 FROM message_runs WHERE state = 'active'")).toEqual([])
        const replies = entriesOf(after.db, runId).filter(([role]) => role === 'assistant')
        if (row['status'] === 'interrupted') {
          seen.interrupted++
          const texts = chatTexts(after.db, runId)
          expect(texts.pop()).toBe(RESTARTED)
          const shown = texts.join('')
          expect(replies).toEqual(shown.trim() ? [['assistant', shown]] : [])
          const ok = rows(
            after.db,
            "SELECT 1 FROM model_calls WHERE run_id = ? AND outcome = 'ok'",
            runId,
          )
          if (ok.length) seen.committed++
          else if (shown.trim()) seen.partial++
        } else expect(replies.length).toBeLessThanOrEqual(1)
        const settled = everything(after.db)
        await restarted.engine.recover()
        expect(everything(after.db)).toEqual(settled)
        await closeAll()
      },
    ),
    { numRuns: 80 },
  )
  // The crashes really fell in each part of a turn.
  expect(Math.min(...Object.values(seen))).toBeGreaterThan(2)
})

test('recovery touches the runs of its own engine only', async () => {
  const made = copyOf()
  const { db } = made
  const runtimes = ['hermes', 'codex', 'claude-code', 'antigravity', 'opencode']
  for (const runtime of runtimes) storeRun(db, `run-${runtime}`, 'reviewer', runtime)
  storeRun(db, 'run-score', 'lead', 'score')
  const others = rows(db, "SELECT * FROM runs WHERE runtime != 'score'")
  await engineOn(made).engine.recover()
  expect(rows(db, "SELECT * FROM runs WHERE runtime != 'score'")).toEqual(others)
  expect(others).toHaveLength(runtimes.length)
  expect(runRow(db, 'run-score')).toMatchObject({ status: 'interrupted' })
})

test('a call left open by reset-history becomes one of unknown cost; how the run ended stays', async () => {
  const made = copyOf()
  const { db } = made
  storeRun(db, 'sr_reset', 'lead', 'score')
  db.sqlite.exec(`
    UPDATE runs SET status = 'interrupted', error = 'history_reset', ended_at = started_at,
      cost_usd = 0.5, cost_kind = 'reported', input_tokens = 1, output_tokens = 1;
    INSERT INTO model_calls (run_id, n, purpose, provider_id, model, outcome, started_at)
      VALUES ('sr_reset', 1, 'turn', 'example', 'm', 'started', '2026-12-22T00:00:00.000Z'),
             ('sr_pruned', 1, 'turn', 'example', 'm', 'started', '2026-12-22T00:00:00.000Z');`)
  await engineOn(made).engine.recover()
  expect(runRow(db, 'sr_reset')).toMatchObject({
    status: 'interrupted',
    error: 'history_reset',
    cost_usd: null,
    cost_kind: 'unknown',
    input_tokens: null,
  })
  expect(rows(db, 'SELECT outcome, cost_kind FROM model_calls')).toEqual([
    { outcome: 'failed', cost_kind: 'unknown' },
    { outcome: 'failed', cost_kind: 'unknown' },
  ])
})
