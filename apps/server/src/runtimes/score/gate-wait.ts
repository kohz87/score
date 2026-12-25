import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ScoreDb } from '../../db/index.ts'
import { closeApproval } from '../../domain/approval-runs.ts'
import { mutate } from '../../domain/approval-writes.ts'
import { runDraft } from '../../domain/engine/run-records.ts'
import { approvalMessage } from '../../domain/message-runs.ts'
import type { DomainEventDraft, Ingest } from '../../hub/ingest.ts'
import { forbiddenNow, look, type Seen, type Sources, type Wanted } from './gate-ledger.ts'
import { setRun } from './run-row.ts'
import { APPROVAL_WAIT_MS } from './tools/limits.ts'
import type { Clock } from './types.ts'

// How a card gets into the approvals and how its calls wait for it. What the answer means is read from the row, by `look`.

export interface WaitDeps extends Sources {
  db: ScoreDb
  ingest: Pick<Ingest, 'submit' | 'onCommitted'>
  clock: Clock
  /** A call of the run began to wait for the person. */
  paused(this: void, runId: string): void
  /** Called once after each `paused` unless the run was stopped: resolves when the run has a place again. */
  resume(this: void, runId: string, signal: AbortSignal): Promise<void>
  onError(this: void, error: unknown): void
}

/** A card that isn't there yet. */
export interface NewCard {
  /** The calls on it, all of one run. */
  calls: readonly Wanted[]
  /** Of the row, and its digest. */
  requestId: string
  digest: string
  insert(
    sqlite: DatabaseSync,
    card: { id: string; createdAt: string; expiresAt: string; digest: string; requestId: string },
  ): void
}
interface Waiting extends Omit<NewCard, 'insert'> {
  approvalId: string
  runId: string
  /** Makes the calls look at their row. It says nothing about the answer. */
  wake(): void
}
export type CardAnswer =
  | { is: 'stopped' }
  /** What it was about ended first. The card is closed, and the run goes on. */
  | { is: 'over' }
  /** Score couldn't ask, or couldn't read the answer. */
  | { is: 'unchecked' }
  /** What the row said for each call, in their order. */
  | { is: 'answered'; approvalId: string; seen: readonly Seen[] }

const running = (sqlite: DatabaseSync, runId: string, now: string): DomainEventDraft[] =>
  setRun(sqlite, runId, now, { status: 'running' }) ? [runDraft(sqlite, runId)] : []

export function createWaiting(deps: WaitDeps, over: (runId: string) => boolean) {
  const { db, ingest, clock, onError } = deps
  const waiting = new Map<string, Waiting>()
  const iso = () => new Date(clock.now()).toISOString()

  ingest.onCommitted((events) => {
    for (const event of events) {
      if (event.type === 'approval.updated')
        for (const card of waiting.values()) if (card.approvalId === event.data.id) card.wake()
      // A rule may have changed: what it forbids now asks nobody any more.
      if (event.type === 'home.changed')
        for (const card of waiting.values()) closeForbidden(card, 'keep')
    }
  })

  const submit = async (
    wanted: Pick<Wanted, 'agentId'>,
    apply: (sqlite: DatabaseSync, now: string) => DomainEventDraft[],
  ): Promise<void> => {
    await ingest.submit({
      source: `score:${wanted.agentId}`,
      identity: `gate:${randomUUID()}`,
      apply: ({ sqlite, now }) => apply(sqlite, now),
    })
  }

  /** Puts the card into the approvals; null when the run was over before that. */
  const putCard = async (
    card: NewCard,
    gone: () => boolean,
  ): Promise<{ approvalId: string; expiresAt: number } | null> => {
    const [first] = card.calls
    const approvalId = randomUUID()
    const expiresAt = clock.now() + APPROVAL_WAIT_MS
    let put = false
    await submit(first!, (sqlite, now) => {
      if (gone() || !setRun(sqlite, first!.runId, now, { status: 'waiting_for_approval' }))
        return []
      put = true
      const at = iso()
      const { digest, requestId } = card
      const row = { id: approvalId, createdAt: at, digest, requestId }
      return [
        ...mutate(sqlite, at, {}, () =>
          card.insert(sqlite, { ...row, expiresAt: new Date(expiresAt).toISOString() }),
        ),
        runDraft(sqlite, first!.runId),
        ...approvalMessage(sqlite, approvalId, at),
      ]
    })
    return put ? { approvalId, expiresAt } : null
  }

  /** Looks at the row at each wake, whoever caused it, until the row says how it ended. */
  const untilAnswered = async (
    { calls, requestId, digest }: NewCard,
    { approvalId, expiresAt }: { approvalId: string; expiresAt: number },
    gone: () => boolean,
    signal: AbortSignal,
    over: AbortSignal | undefined,
  ): Promise<readonly Seen[] | 'stopped' | 'over'> => {
    const seen = () => {
      const now = db.read((sqlite) => calls.map((call) => look(sqlite, approvalId, call, deps)))
      // They share one run and one row, so all have stopped or wait, or none has.
      return now.includes('stopped') ? 'stopped' : now
    }
    let wake: () => void = () => undefined
    const onAbort = () => wake()
    signal.addEventListener('abort', onAbort)
    over?.addEventListener('abort', onAbort)
    const { runId } = calls[0]!
    waiting.set(requestId, { approvalId, runId, calls, requestId, digest, wake: onAbort })
    try {
      for (;;) {
        const woken = new Promise<void>((resolve) => (wake = resolve))
        if (gone()) return 'stopped'
        const now = seen()
        if (now[0] !== 'pending') return now
        if (over?.aborted) {
          await submit(calls[0]!, (sqlite) =>
            closeApproval(sqlite, approvalId, 'call_ended', iso()),
          )
          return 'over'
        }
        const left = expiresAt - clock.now()
        if (left <= 0) {
          // An answer that was committed first stays: then the row isn't open any more.
          await submit(calls[0]!, (sqlite) => closeApproval(sqlite, approvalId, 'expired', iso()))
          return seen()
        }
        const timer = new AbortController()
        void clock.sleep(left, timer.signal).then(wake, () => undefined)
        await woken
        timer.abort()
      }
    } finally {
      waiting.delete(requestId)
      signal.removeEventListener('abort', onAbort)
      over?.removeEventListener('abort', onAbort)
    }
  }

  /** After an error while a call waited: its card goes, and the run goes on. Tried twice: the first error may be over. */
  const giveUp = async (wanted: Wanted, approvalId: string): Promise<void> => {
    for (let left = 2; left > 0; left -= 1)
      try {
        await submit(wanted, (sqlite, now) => [
          ...closeApproval(sqlite, approvalId, 'cancelled', iso()),
          ...running(sqlite, wanted.runId, now),
        ])
        return
      } catch (error) {
        onError(error)
      }
  }

  /** Whether a yes to this card would start nothing. Then it is closed, and says why, before any answer to it can count. */
  const closeForbidden = ({ calls, approvalId }: Waiting, unread: 'keep' | 'close'): boolean => {
    let whys: (ReturnType<typeof forbiddenNow> | 'cancelled')[]
    try {
      whys = db.read((sqlite) => calls.map((call) => forbiddenNow(sqlite, call, deps)))
    } catch (error) {
      onError(error)
      whys = [unread === 'close' ? 'cancelled' : null]
    }
    const reason = whys[0]
    // One that may still run is worth an answer; the others are looked at again before they start.
    if (!reason || whys.includes(null)) return false
    submit(calls[0]!, (sqlite) => closeApproval(sqlite, approvalId, reason, iso())).catch(
      (error: unknown) => {
        onError(error)
        return giveUp(calls[0]!, approvalId)
      },
    )
    return true
  }

  return {
    waiting,
    submit,
    closeForbidden,
    /** Asks the person once about all calls of the card. `needed`: aborted when nobody needs the answer any more. */
    async ask(card: NewCard, signal: AbortSignal, needed?: AbortSignal): Promise<CardAnswer> {
      const first = card.calls[0]!
      const { runId } = first
      const gone = () => signal.aborted || over(runId)
      if (needed?.aborted) return { is: 'over' }
      let put: Awaited<ReturnType<typeof putCard>>
      try {
        put = await putCard(card, gone)
      } catch (error) {
        onError(error)
        return { is: 'unchecked' }
      }
      if (!put) return { is: 'stopped' }
      let seen: readonly Seen[] | 'stopped' | 'over' | null
      try {
        deps.paused(runId)
        seen = await untilAnswered(card, put, gone, signal, needed)
        if (seen !== 'stopped') await submit(first, (sqlite, now) => running(sqlite, runId, now))
      } catch (error) {
        onError(error)
        seen = null
        // A run that is stopping ends its cards itself.
        if (!gone()) await giveUp(first, put.approvalId)
      }
      if (gone() || seen === 'stopped') return { is: 'stopped' }
      try {
        // Also after a "no": the turn goes on. Without a place it can't, so another error than a stop is the caller's.
        await deps.resume(runId, signal)
      } catch (error) {
        if (gone()) return { is: 'stopped' }
        throw error
      }
      if (gone()) return { is: 'stopped' }
      if (seen === 'over') return { is: 'over' }
      return seen ? { is: 'answered', approvalId: put.approvalId, seen } : { is: 'unchecked' }
    },
  }
}
