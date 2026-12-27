import { COMPACT_KEEP_RECENT_DEFAULT } from '@score/contract'
import type { ScoreDb } from '../../db/index.ts'
import { appendRunMessage, noteRunProgress } from '../../domain/message-runs.ts'
import { readRun, runDraft, runLifecycle } from '../../domain/engine/run-records.ts'
import { serviceCost } from '../../domain/prices/search-fee.ts'
import type { SearchServiceId } from '../../domain/web-search/services.ts'
import type { DomainEventDraft, Ingest } from '../../hub/ingest.ts'
import { redactBounded, withoutCutSecret } from '../../redact.ts'
import type { DatabaseSync } from 'node:sqlite'
import { heldPictures, personPictures } from './pictures.ts'
import { setRun, totalsOf } from './run-row.ts'
import { spendState } from './spend.ts'
import { showEnd, showStart, thinkingSeq } from './tool-views.ts'
import type { AskedCall, CheckedCall, ToolResult } from './tools/types.ts'
import { addEntry, addResult, addSummary, liveEntries, type SessionKey } from './transcript.ts'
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
/** What a web search pays with: a call of the run like the model's own, under the same limits. */
export interface PaidSearches extends Pick<TurnStore, 'spend' | 'endCall'> {
  /** The same as for a call to a model, or a search service instead of one. */
  beginCall(target: ModelTarget | ServiceTarget, purpose?: CallPurpose): Promise<number>
  /** The `ok` row with its searches, and the run's totals. `credits`: of a service, whose call is one search. */
  commitSearch(n: number, used: SearchUse): Promise<void>
}
export type CallPurpose = 'turn' | 'compact' | 'search'
export interface ServiceTarget {
  service: SearchServiceId
}
export type SearchUse = { usage: Usage | null; searches: number } | { credits: number | null }

/** The loop's store, what the tools of the turn write, and `close`: the engine calls it when the turn is over. */
export interface ClosableTurnStore extends Omit<TurnStore, 'beginCall'>, PaidSearches {
  /** It throws when the run is over: then the tool must not run. */
  toolStarted(call: AskedCall, checked: CheckedCall): Promise<void>
  /** The result, once per call. `callId`: the vendor's. It throws when the run is over: then nothing was stored. */
  toolDone(call: AskedCall & { callId: string }, result: ToolResult): Promise<void>
  /** Nothing is written after it. */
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
  const targets = new Map<number, ModelTarget | ServiceTarget>()
  const waiting: Waiting = { text: '', thinking: '', thinkingStored: 0, thought: false }
  const timer = new AbortController()
  let observations = 0
  let call = 0
  let closed = false
  let writtenAt = Number.NEGATIVE_INFINITY
  let scheduled = false
  let writing: Promise<void> = Promise.resolve()
  let failure: { error: unknown } | undefined
  /** What the tools that run were allowed to do, for the people who watch. */
  const shownCalls = new Map<string, CheckedCall>()

  /** One write to an open run. A run that has ended keeps what it has: then this answers false. */
  const observe = async (
    apply: (sqlite: DatabaseSync, now: string) => DomainEventDraft[],
  ): Promise<boolean> => {
    let open = false
    await ingest.submit({
      source: `score:${run.agentId}`,
      identity: `score:${run.runId}:${++observations}`,
      apply({ sqlite, now }) {
        open = !runLifecycle.isTerminal(readRun(sqlite, run.runId).status)
        return open ? apply(sqlite, now) : []
      },
    })
    return open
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
          .run(run.runId, thinkingSeq(n), redactBounded(withoutCutSecret(kept), THINKING_BYTES))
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

  /** The row of a call that ended well. `searches`: only of a web search. */
  const settled = (
    n: number,
    {
      usage: used,
      searches,
      credits = null,
    }: { usage: Usage | null; searches?: number; credits?: number | null },
  ) => {
    const target = targets.get(n)
    if (!target) throw new Error(`Call ${n} was never begun`)
    const usage = wholeUsage(used)
    // Before the transaction: a price is read from the database too.
    const cost =
      'service' in target
        ? serviceCost(target.service, credits)
        : costOf(deps, target, usage, searches)
    const settle = (sqlite: DatabaseSync, now: string): boolean =>
      sqlite
        .prepare(
          `UPDATE model_calls SET outcome = 'ok', ended_at = ?, input_tokens = ?, cached_tokens = ?,
             cache_write_tokens = ?, output_tokens = ?, reasoning_tokens = ?, cost_usd = ?, price_version = ?, cost_kind = ?,
             searches = ?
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
          searches ?? null,
          run.runId,
          n,
        ).changes !== 0
    return { model: 'service' in target ? null : target.model, settle }
  }

  return {
    history: (maxBytes) => {
      assertOpen()
      return Promise.resolve(db.read((sqlite) => liveEntries(sqlite, run, run.runId, maxBytes)))
    },
    wholeHistory: () => {
      assertOpen()
      return Promise.resolve(db.read((sqlite) => liveEntries(sqlite, run, run.runId, null).entries))
    },
    pictures: (turnIds) => {
      assertOpen()
      return Promise.resolve(db.read((sqlite) => personPictures(sqlite, run, turnIds)))
    },
    heldPictures: (target) => {
      assertOpen()
      return Promise.resolve(db.read((sqlite) => heldPictures(sqlite, run, target)))
    },
    async beginCall(target, purpose = 'turn') {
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
            `INSERT INTO model_calls
               (run_id, n, purpose, provider_id, model, service, outcome, started_at, cost_usd, cost_kind)
             VALUES (?, ?, ?, ?, ?, ?, 'started', ?, ?, ?)`,
          )
          .run(
            ...[run.runId, next.n, purpose],
            ...('service' in target
              ? [null, null, target.service]
              : [target.providerId, target.model, null]),
            new Date(clock.now()).toISOString(),
            // SearXNG is free however the call ends, also when Score itself ends in the middle of it.
            ...('service' in target && target.service === 'searxng'
              ? [0, 'estimated']
              : [null, 'unknown']),
          )
        return next.n
      })
      targets.set(n, target)
      // The step that asked for a search goes on.
      if (purpose === 'search') return n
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
      const { model, settle } = settled(n, { usage: step.usage })
      await observe((sqlite, now) => {
        if (!settle(sqlite, now)) return []
        // A reply that reached its length limit may stop in the middle of a key.
        const text = withoutCutSecret(step.text)
        const { calls = [], held = new Map() } = step
        if (text.trim() || calls.length > 0)
          addEntry(sqlite, { ...run, role: 'assistant', text, step: n, calls, held }, now)
        // The model that answered: after a fallback it isn't the one the turn began with.
        setRun(sqlite, run.runId, now, { ...totalsOf(sqlite, run.runId), model })
        return [runDraft(sqlite, run.runId)]
      })
    },
    async commitSearch(n, used) {
      assertOpen()
      const { settle } = settled(
        n,
        'credits' in used ? { ...used, usage: null, searches: 1 } : used,
      )
      await observe((sqlite, now) => {
        if (!settle(sqlite, now)) return []
        setRun(sqlite, run.runId, now, totalsOf(sqlite, run.runId))
        return [runDraft(sqlite, run.runId)]
      })
    },
    async saveSummary({ text, coversTo, before, after }) {
      assertOpen()
      await flush(true)
      const { runId, turnId, agentId, sessionId } = run
      let stored = false
      await observe((sqlite, now) => {
        stored = addSummary(sqlite, { session: run, runId, turnId, text, coversTo }, now)
        if (!stored) return []
        const { room_id: roomId } = sqlite
          .prepare('SELECT room_id FROM score_sessions WHERE agent_id = ? AND session_id = ?')
          .get(agentId, sessionId) as { room_id: string }
        const data = {
          ...{ commandId: `score:${runId}:${coversTo}`, agentId, sessionId, roomId },
          ...{ status: 'compacted' as const, reason: null, before, after, memoryNote: null },
          keepRecent: COMPACT_KEEP_RECENT_DEFAULT,
        }
        return [{ type: 'session.compacted', data }]
      })
      return stored
    },
    async toolStarted(call, checked) {
      assertOpen()
      await flush(true)
      shownCalls.set(call.requestId, checked)
      const { runId, agentId } = run
      const { step, call: at } = call
      const shown = await observe((sqlite, now) =>
        showStart(sqlite, { runId, agentId, step, call: at }, checked, now),
      )
      if (!shown) throw new Error('This run is over, so its tool was not started')
    },
    async toolDone(call, result) {
      assertOpen()
      const { step, call: at, callId } = call
      const { runId, agentId } = run
      const checked = shownCalls.get(call.requestId)
      const stored = await observe((sqlite, now) => {
        const { state, text } = result
        const picture = result.picture?.mediaId
        const said = { callId, ok: state === 'ok', text, picture }
        addResult(sqlite, { ...run, step, call: at, ...said }, now)
        return checked
          ? showEnd(sqlite, { runId, agentId, step, call: at }, checked, result, now)
          : []
      })
      shownCalls.delete(call.requestId)
      if (!stored) throw new Error('This run is over, so a result was not stored')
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
  searches?: number,
): CallCost {
  try {
    const cost = deps.priceCall({ providerId, model, usage, ...(searches ? { searches } : {}) })
    if (cost.kind === 'unknown' || (Number.isFinite(cost.usd) && cost.usd >= 0)) return cost
  } catch (error) {
    deps.onError(error)
  }
  return { kind: 'unknown' }
}
