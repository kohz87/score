import type { ScoreDb } from '../../db/index.ts'
import { appendRunMessage, noteRunProgress } from '../../domain/message-runs.ts'
import { readRun, runDraft, runLifecycle } from '../../domain/engine/run-records.ts'
import type { DomainEventDraft, Ingest } from '../../hub/ingest.ts'
import { redactBounded, withoutCutSecret } from '../../redact.ts'
import type { DatabaseSync } from 'node:sqlite'
import { setRun, totalsOf } from './run-row.ts'
import { spendState } from './spend.ts'
import { addEntry, liveEntries, type SessionKey } from './transcript.ts'
import type { CallCost, Clock, ModelTarget, PriceCall, TurnStore, Usage } from './types.ts'

/** Pieces of a reply that arrive within this time are stored together. */
const JOIN_MS = 100
const THINKING_BYTES = 4096
/** Far more than is kept: what is read of a call's thinking, so that a key is found before the text is cut. */
const THINKING_READ = 16 * 1024
/** A model that thinks on after that shows this often that it is alive: the chat calls a reply stalled after 60 s. */
const ALIVE_MS = 5000

export interface RunRef extends SessionKey {
  runId: string
  turnId: string
}
/** The loop's store, and `close`, which the engine calls when the turn is over: nothing is written after it. */
export interface ClosableTurnStore extends TurnStore {
  close(): Promise<void>
}

/** The text pieces and thinking that wait to be stored. */
interface Waiting {
  text: string
  thinking: string
  /** How much of the thinking is stored. */
  thinkingStored: number
  /** Thinking came since the last write, stored or not. */
  thought: boolean
}

export function createTurnStore(
  deps: {
    db: ScoreDb
    ingest: Pick<Ingest, 'submit'>
    clock: Clock
    priceCall: PriceCall
    onError: (error: unknown) => void
  },
  run: RunRef,
): ClosableTurnStore {
  const { db, ingest, clock } = deps
  const targets = new Map<number, ModelTarget>()
  const waiting: Waiting = { text: '', thinking: '', thinkingStored: 0, thought: false }
  const timer = new AbortController()
  let observations = 0
  let call = 0
  let closed = false
  let writtenAt = Number.NEGATIVE_INFINITY
  let scheduled = false
  let writing: Promise<void> = Promise.resolve()
  let failure: { error: unknown } | undefined

  /** One write to an open run. A run that has ended keeps what it has. */
  const observe = async (
    apply: (sqlite: DatabaseSync, now: string) => DomainEventDraft[],
  ): Promise<void> => {
    await ingest.submit({
      source: `score:${run.agentId}`,
      identity: `score:${run.runId}:${++observations}`,
      apply: ({ sqlite, now }) =>
        runLifecycle.isTerminal(readRun(sqlite, run.runId).status) ? [] : apply(sqlite, now),
    })
  }
  const assertOpen = () => {
    if (failure) throw failure.error
    if (closed) throw new Error('This turn is over')
  }

  const write = async (whole: boolean): Promise<void> => {
    const { text, thinking } = waiting
    // Half a key has no shape: while thinking goes on, its last word waits for the rest.
    const kept = whole ? thinking : withoutLastWord(thinking)
    const thought = kept.length > waiting.thinkingStored
    const alive = waiting.thought && clock.now() - writtenAt >= ALIVE_MS
    if (!text && !thought && !alive) return
    waiting.text = ''
    waiting.thinkingStored = kept.length
    waiting.thought = false
    writtenAt = clock.now()
    const n = call
    await observe((sqlite, now) => {
      const drafts = noteRunProgress(sqlite, run.runId, now, { announce: !text })
      if (thought)
        sqlite
          .prepare(
            `INSERT INTO run_thinking (run_id, seq, text) VALUES (?, ?, ?)
             ON CONFLICT (run_id, seq) DO UPDATE SET text = excluded.text`,
          )
          .run(run.runId, n, redactBounded(withoutCutSecret(kept), THINKING_BYTES))
      if (text) drafts.push(...appendRunMessage(sqlite, run.runId, text, now))
      return drafts
    })
  }
  /** Stores what waits, after what is being stored. A failure stays: the text it lost can't be shown out of order. */
  const flush = (whole: boolean): Promise<void> => {
    writing = writing.then(async () => {
      if (failure) throw failure.error
      try {
        await write(whole)
      } catch (error) {
        failure = { error }
        throw error
      }
    })
    // Whoever flushes sees the error; the chain itself must not count as unhandled.
    writing.catch(() => undefined)
    return writing
  }
  /** At once after a quiet moment, so the first words don't wait; else together with what follows shortly. */
  const soon = async (): Promise<void> => {
    if (clock.now() - writtenAt >= JOIN_MS) return flush(false)
    if (scheduled) return
    scheduled = true
    void clock
      .sleep(JOIN_MS, timer.signal)
      .then(() => {
        scheduled = false
        return flush(false)
      })
      // An abort ends the wait: `close` has stored the rest. A failed write is thrown by the loop's next call.
      .catch(() => undefined)
  }

  return {
    history: (maxBytes) => {
      assertOpen()
      return Promise.resolve(db.read((sqlite) => liveEntries(sqlite, run, run.runId, maxBytes)))
    },
    async beginCall(target) {
      assertOpen()
      await flush(true)
      // On disk before the paid call is made: after a power cut nothing may look as if it was never sent.
      const n = db.durableTx((sqlite) => {
        if (runLifecycle.isTerminal(readRun(sqlite, run.runId).status))
          throw new Error('This run has ended')
        const next = sqlite
          .prepare('SELECT COALESCE(MAX(n), 0) + 1 AS n FROM model_calls WHERE run_id = ?')
          .get(run.runId) as { n: number }
        sqlite
          .prepare(
            `INSERT INTO model_calls (run_id, n, purpose, provider_id, model, outcome, started_at)
             VALUES (?, ?, 'turn', ?, ?, 'started', ?)`,
          )
          .run(
            run.runId,
            next.n,
            target.providerId,
            target.model,
            new Date(clock.now()).toISOString(),
          )
        return next.n
      })
      targets.set(n, target)
      call = n
      waiting.thinking = ''
      waiting.thinkingStored = 0
      return n
    },
    async endCall(n, end) {
      assertOpen()
      await flush(true)
      await observe((sqlite, now) => {
        const { changes } = sqlite
          .prepare(
            `UPDATE model_calls SET outcome = ?, error_code = ?, ended_at = ?
             WHERE run_id = ? AND n = ? AND outcome = 'started'`,
          )
          .run(end.outcome, end.code, now, run.runId, n)
        if (!changes) return []
        setRun(sqlite, run.runId, now, totalsOf(sqlite, run.runId))
        return [runDraft(sqlite, run.runId)]
      })
    },
    async commitStep(n, step) {
      assertOpen()
      await flush(true)
      const target = targets.get(n)
      if (!target) throw new Error(`Call ${n} was never begun`)
      const usage = wholeUsage(step.usage)
      // Before the transaction: a price is read from the database too.
      const cost = costOf(deps, target, usage)
      await observe((sqlite, now) => {
        const { changes } = sqlite
          .prepare(
            `UPDATE model_calls SET outcome = 'ok', ended_at = ?, input_tokens = ?, cached_tokens = ?,
               cache_write_tokens = ?, output_tokens = ?, reasoning_tokens = ?, cost_usd = ?, price_version = ?, cost_kind = ?
             WHERE run_id = ? AND n = ? AND outcome = 'started'`,
          )
          .run(
            now,
            usage?.input ?? null,
            usage?.cachedInput ?? null,
            usage?.cacheWrite ?? null,
            usage?.output ?? null,
            usage?.reasoning ?? null,
            cost.kind === 'unknown' ? null : cost.usd,
            cost.kind === 'unknown' ? null : cost.priceVersion,
            cost.kind,
            run.runId,
            n,
          )
        if (!changes) return []
        // A reply that reached its length limit may stop in the middle of a key.
        const text = withoutCutSecret(step.text)
        if (text.trim()) addEntry(sqlite, { ...run, role: 'assistant', text }, now)
        // The model that answered: after a fallback it isn't the one the turn began with.
        setRun(sqlite, run.runId, now, { ...totalsOf(sqlite, run.runId), model: target.model })
        return [runDraft(sqlite, run.runId)]
      })
    },
    async show(delta) {
      assertOpen()
      waiting.text += delta
      await soon()
    },
    async think(delta) {
      assertOpen()
      if (waiting.thinking.length < THINKING_READ) waiting.thinking += delta
      waiting.thought = true
      await soon()
    },
    spend: () => {
      assertOpen()
      return Promise.resolve(db.read((sqlite) => spendState(sqlite, run.runId)))
    },
    async close() {
      if (closed) return
      closed = true
      timer.abort()
      await flush(true)
    },
  }
}

function withoutLastWord(text: string): string {
  let end = text.length
  while (end > 0 && !/\s/.test(text[end - 1]!)) end--
  return text.slice(0, end)
}

/** Counts the database can hold, or none at all: a count that is no whole number says nothing about the others. */
function wholeUsage(usage: Usage | null): Usage | null {
  if (!usage) return null
  const { input, cachedInput, cacheWrite, output, reasoning } = usage
  return [input, cachedInput, cacheWrite, output, reasoning].every(
    (count) => Number.isSafeInteger(count) && count >= 0,
  )
    ? usage
    : null
}

/** A price that can't be worked out must not lose the reply that was paid for: its cost is then unknown. */
function costOf(
  deps: { priceCall: PriceCall; onError: (error: unknown) => void },
  { providerId, model }: ModelTarget,
  usage: Usage | null,
): CallCost {
  try {
    const cost = deps.priceCall({ providerId, model, usage })
    if (cost.kind === 'unknown' || (Number.isFinite(cost.usd) && cost.usd >= 0)) return cost
  } catch (error) {
    deps.onError(error)
  }
  return { kind: 'unknown' }
}
