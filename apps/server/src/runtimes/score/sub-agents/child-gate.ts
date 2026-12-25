import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { patchApproval } from '../../../domain/approval-store.ts'
import { mutate } from '../../../domain/approval-writes.ts'
import { readRun, runDraft } from '../../../domain/engine/run-records.ts'
import type { DomainEventDraft, Ingest } from '../../../hub/ingest.ts'
import { redactBounded } from '../../../redact.ts'
import type { Gate, GateDeps } from '../gate.ts'
import { setRun } from '../run-row.ts'
import type { Clock } from '../types.ts'

// The gate of a helper is the gate of its parent: the same rules, facts and session. What differs is who gives a place back
// while the person is asked, whose name is on the card, and that a run can have more than one card open.

/** The team's gate once more, with these parts in place of the engine's. */
export type MakeGate = (own: Pick<GateDeps, 'ingest' | 'paused' | 'resume'>) => Gate

export interface Asker {
  childId: string
  runId: string
  agentId: string
}
export interface ChildGates {
  /** `close` when the helper has ended. */
  open(who: Asker, hooks: Pick<GateDeps, 'paused' | 'resume'>): { gate: Gate; close(): void }
  /** The turn's gate, which also finds the calls of helpers. */
  joined(gate: Gate): Gate
}

const CARD_BYTES = 2048
const CardRow = z.object({ id: z.string(), description: z.string(), request_id: z.string() })

/** Says on a new card who asks. Without room for the words it still names the agent, and the helper in its own column. */
function signCard(
  sqlite: DatabaseSync,
  { childId, runId, agentId }: Asker,
  asked: ReadonlySet<string>,
  at: string,
): DomainEventDraft[] {
  const found = z
    .array(CardRow)
    .parse(
      sqlite
        .prepare(
          `SELECT id, description, request_id FROM approvals WHERE origin = 'score-agent' AND profile = ? AND session_key = ?
           AND status = 'pending' AND hook_session_id IS NULL`,
        )
        .all(agentId, runId),
    )
    // What the server of a connector asks about a call is named after it (`gate-server.ts`).
    .find((row) => asked.has(row.request_id.replace(/:q\d+$/, '')))
  if (!found) return []
  const { id, description } = found
  const signed = `${description}\nAsked by a helper of ${agentId}.`
  const fits = redactBounded(signed, CARD_BYTES) === signed
  return mutate(sqlite, at, {}, () =>
    patchApproval(
      sqlite,
      id,
      { hook_session_id: childId, ...(fits ? { description: signed } : {}) },
      at,
    ),
  )
}

/** One answer doesn't end the wait of a run that has another card open. */
function stillWaiting(sqlite: DatabaseSync, runId: string, now: string): DomainEventDraft[] {
  if (readRun(sqlite, runId).status !== 'running') return []
  const open = sqlite
    .prepare(
      "SELECT 1 FROM approvals WHERE run_id = ? AND origin = 'score-agent' AND status = 'pending' LIMIT 1",
    )
    .get(runId)
  if (!open || !setRun(sqlite, runId, now, { status: 'waiting_for_approval' })) return []
  return [runDraft(sqlite, runId)]
}

export function childGates(
  makeGate: MakeGate,
  { ingest, clock }: { ingest: Pick<Ingest, 'submit' | 'onCommitted'>; clock: Clock },
): ChildGates {
  const live = new Map<string, { runId: string; gate: Gate }>()
  return {
    open(who, hooks) {
      /** Its calls of this step: a list has several, and any of them may name the card. */
      let asked: ReadonlySet<string> = new Set()
      const leave: (() => void)[] = []
      const own = makeGate({
        ...hooks,
        ingest: {
          submit: (observation) =>
            ingest.submit({
              ...observation,
              apply: (context) => {
                const drafts = observation.apply(context)
                const { sqlite, now } = context
                const at = new Date(clock.now()).toISOString()
                drafts.push(...signCard(sqlite, who, asked, at))
                return [...drafts, ...stillWaiting(sqlite, who.runId, now)]
              },
            }),
          onCommitted(listener) {
            const stop = ingest.onCommitted(listener)
            leave.push(stop)
            return stop
          },
        },
      })
      const gate: Gate = {
        ...own,
        ask(call, run, signal) {
          // A helper has one step at a time.
          asked = new Set([call.requestId])
          return own.ask(call, run, signal)
        },
        askList(calls, run, signal) {
          asked = new Set(calls.map(({ requestId }) => requestId))
          return own.askList(calls, run, signal)
        },
      }
      live.set(who.childId, { runId: who.runId, gate })
      return {
        gate,
        close() {
          live.delete(who.childId)
          for (const stop of leave) stop()
        },
      }
    },
    joined(gate) {
      const helpersOf = (runId: string | null) =>
        [...live.values()].filter((each) => each.runId === runId).map((each) => each.gate)
      return {
        ...gate,
        answered: (req) =>
          [gate, ...helpersOf(req.runId)].some((each) => each.answered(req) === 'applied')
            ? 'applied'
            : 'not_pending',
        waiting: (runId) => [gate, ...helpersOf(runId)].some((each) => each.waiting(runId)),
        close(runId) {
          for (const each of [gate, ...helpersOf(runId)]) each.close(runId)
        },
      }
    },
  }
}
