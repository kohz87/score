import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { ScoreDb } from '../../../db/index.ts'
import { readRun, runLifecycle } from '../../../domain/engine/run-records.ts'
import { liveActivityDraft } from '../../../domain/message-runs-cards.ts'
import type { DomainEventDraft, Ingest } from '../../../hub/ingest.ts'
import { thinkingSeq } from '../tool-views.ts'
import { addEntry, upsertSession } from '../transcript.ts'
import { createTurnStore, type ClosableTurnStore, type RunRef } from '../turn-store.ts'
import type { Clock, PriceCall } from '../types.ts'
import type { CallTurns } from './call-turns.ts'

// What a helper stores: under its parent's run and turn, in a session of its own. So deleting the room or the run deletes it
// too, its calls count for the run's cost, and no reader of the parent's session finds it.

export interface ChildStoreDeps {
  db: ScoreDb
  ingest: Pick<Ingest, 'submit'>
  clock: Clock
  priceCall: PriceCall
  onError(this: void, error: unknown): void
}
export interface ChildSession {
  /** `sessionId` is the parent's. */
  parent: RunRef
  childId: string
  roomId: string
  jobId: string
  /** The `delegate` call of the parent. */
  step: number
  call: number
}

export async function openChildStore(
  deps: ChildStoreDeps & { callTurns: CallTurns },
  child: ChildSession,
  input: string,
): Promise<{ store: ClosableTurnStore; lastText(): string; calls: readonly number[] }> {
  const { parent, childId, roomId, jobId } = child
  const { runId } = parent
  const own: RunRef = { ...parent, sessionId: childId }
  await deps.ingest.submit({
    source: `score:${parent.agentId}`,
    identity: `score:${runId}:${childId}:begun`,
    apply({ sqlite, now }) {
      if (runLifecycle.isTerminal(readRun(sqlite, runId).status))
        throw new Error('This run is over, so no helper was started')
      upsertSession(sqlite, { ...own, roomId, jobId }, now)
      addEntry(sqlite, { ...own, role: 'user', text: input }, now)
      return []
    },
  })

  let starting: number | null = null
  let last = ''
  const calls: number[] = []
  const store = createTurnStore(
    {
      ...deps,
      ingest: {
        // The turn's own store counts its writes from 1 under the same run.
        submit: (observation) =>
          deps.ingest.submit({
            ...observation,
            identity: `${observation.identity}:${childId}`,
            apply(context) {
              const drafts = observation.apply(context)
              return starting === null
                ? drafts
                : underParent(context.sqlite, child, starting, drafts)
            },
          }),
      },
    },
    own,
  )
  const { callTurns } = deps
  const limited = () =>
    deps.db.sqlite
      .prepare('SELECT 1 FROM jobs WHERE id = ? AND spend_cap_usd IS NOT NULL')
      .get(jobId) !== undefined
  /** Its call is over, or it makes none. */
  const paid = () => callTurns.leave(jobId, childId)
  // Nothing of its words goes to the chat. The reply only shows that somebody is still at work.
  const alive = () => store.think('')
  return {
    lastText: () => last,
    calls,
    store: {
      ...store,
      async beginCall(target, purpose) {
        const n = await store.beginCall(target, purpose)
        calls.push(n)
        return n
      },
      async spend(signal) {
        await callTurns.enter(jobId, childId, limited, signal)
        const state = await store.spend(signal)
        if (state !== 'ok') paid()
        return state
      },
      endCall: (n, end) => store.endCall(n, end).finally(paid),
      show: alive,
      think: alive,
      async commitStep(n, step) {
        await store.commitStep(n, step).finally(paid)
        if (step.text.trim() !== '') last = step.text
      },
      commitSearch: (n, used) => store.commitSearch(n, used).finally(paid),
      close() {
        paid()
        return store.close()
      },
      async toolStarted(call, checked) {
        starting = thinkingSeq(call.step) + call.call
        try {
          await store.toolStarted(call, checked)
        } finally {
          starting = null
        }
      },
    },
  }
}

/** Hangs the tool that just started under the call of the parent, in the reply and in Watch. */
function underParent(
  sqlite: DatabaseSync,
  { parent: { runId }, step, call }: ChildSession,
  seq: number,
  drafts: DomainEventDraft[],
): DomainEventDraft[] {
  const row = sqlite
    .prepare(
      `UPDATE tool_calls SET parent_call_id =
         (SELECT p.call_id FROM tool_calls p WHERE p.run_id = ?1 AND p.seq = ?2)
       WHERE run_id = ?1 AND seq = ?3 AND parent_call_id IS NULL RETURNING parent_call_id`,
    )
    .get(runId, thinkingSeq(step) + call, seq)
  const parentCallId = z.string().safeParse(row?.['parent_call_id']).data
  if (parentCallId === undefined) return drafts
  const placed = drafts.flatMap((draft): DomainEventDraft[] => {
    // Made again below: this one shows the tool as the parent's own.
    if (draft.type === 'message.updated') return []
    if (draft.type !== 'watch.frame') return [draft]
    const { agentId, seq: frame } = draft.data
    sqlite
      .prepare('UPDATE watch_frames SET parent_call_id = ? WHERE agent_id = ? AND seq = ?')
      .run(parentCallId, agentId, frame)
    return [{ ...draft, data: { ...draft.data, parentCallId } }]
  })
  return [...placed, ...liveActivityDraft(sqlite, runId)]
}
