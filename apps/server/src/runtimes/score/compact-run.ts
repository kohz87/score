import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import type { CompactFailureReason, SessionCompacted } from '@score/contract'
import { agentAdmits } from '../../domain/agent-lifecycle.ts'
import { readRun, runDraft, runLifecycle } from '../../domain/engine/run-records.ts'
import { getScoreAgent } from '../../domain/score-agents/store.ts'
import type { AgentEngine } from '../../engines/registry.ts'
import type { ApplyContext } from '../../hub/ingest.ts'
import { compactSession } from './compact.ts'
import { coversTo, summaryEntry } from './compaction-plan.ts'
import { entryBytes, estimateTokens, requestTokens } from './context.ts'
import type { ScoreEngineDeps } from './engine.ts'
import { finishRun, type RunEnd } from './finish.ts'
import type { Places } from './places.ts'
import { pairTools } from './tool-pairs.ts'
import { addSummary, liveEntries, type SessionKey } from './transcript.ts'
import { createTurnStore } from './turn-store.ts'
import { TurnError, type Entry, type ModelTarget } from './types.ts'

// A summary that a person asked for (RT-runtime.md 8.2). It has a run of its own, so that every paid call belongs to one, but
// no turn and no message: nothing that counts turns sees it.

type CompactSessionResult = Awaited<ReturnType<NonNullable<AgentEngine['compactSession']>>>
export type CompactDeps = Pick<
  ScoreEngineDeps,
  'db' | 'ingest' | 'clock' | 'provider' | 'priceCall' | 'windowOf' | 'frozen' | 'onError'
> & {
  /** The engine's own: a summary takes one of the places that turns take. */
  places: Pick<Places, 'take' | 'give'>
}
export interface CompactAsk extends SessionKey {
  /** The newest turns that stay word for word. */
  keepRecent: number
}
interface Plan {
  entries: Entry[]
  point: number
  target: ModelTarget
}

/** The waits before an end that couldn't be stored is stored again. After that the next start ends the run. */
const FINISH_RETRY_MS = [100, 1000, 5000]

const failed = (reason: CompactFailureReason): CompactSessionResult => ({
  status: 'failed',
  reason,
})
const sizeOf = (entries: readonly Entry[]) => {
  const messages = pairTools(entries)
  return { messages: messages.length, tokens: requestTokens('', messages) }
}

/** `signal`: the server is closing. It never rejects. */
export async function compactByHand(
  deps: CompactDeps,
  ask: CompactAsk,
  signal: AbortSignal,
): Promise<CompactSessionResult> {
  const runId = `sr_${randomUUID()}`
  if (!deps.places.take(runId)) return failed('session_busy')
  try {
    const plan = await begin(deps, ask, runId)
    return 'status' in plan ? plan : await play(deps, ask, runId, plan, signal)
  } catch (error) {
    deps.onError(error)
    return failed('compact_failed')
  } finally {
    deps.places.give(runId)
  }
}

/** Looks at the session and stores the run in one write, so no turn can come between the two. */
async function begin(
  deps: CompactDeps,
  ask: CompactAsk,
  runId: string,
): Promise<Plan | CompactSessionResult> {
  let found = failed('compact_failed') as Plan | CompactSessionResult
  await deps.ingest.submit({
    source: `score:${ask.agentId}`,
    identity: `score:${runId}:admitted`,
    apply({ sqlite, now }) {
      found = planOf(sqlite, deps, ask, runId)
      if ('status' in found) return []
      sqlite
        .prepare(
          `INSERT INTO runs (id, profile, origin, session_id, status, model, started_at, updated_at, runtime)
           VALUES (?, ?, 'score', ?, 'running', ?, ?, ?, 'score')`,
        )
        .run(runId, ask.agentId, ask.sessionId, found.target.model, now, now)
      return [runDraft(sqlite, runId)]
    },
  })
  return found
}

function planOf(
  sqlite: DatabaseSync,
  deps: CompactDeps,
  ask: CompactAsk,
  runId: string,
): Plan | CompactSessionResult {
  const { agentId, sessionId, keepRecent } = ask
  const session = sqlite
    .prepare('SELECT 1 FROM score_sessions WHERE agent_id = ? AND session_id = ?')
    .get(agentId, sessionId)
  if (!session) return failed('no_session')
  const agent = getScoreAgent(sqlite, agentId)
  if (!agent || deps.frozen() !== null || !agentAdmits(sqlite, agentId))
    return failed('compact_failed')
  if (isBusy(sqlite, ask)) return failed('session_busy')
  const { entries } = liveEntries(sqlite, ask, runId, null)
  // Only the number of turns counts here: the person chose what stays, so no number of tokens is kept beside it.
  const point = coversTo(
    { entries, tokensOf: (entry) => estimateTokens(entryBytes(entry)) },
    { turns: keepRecent, tokens: 0 },
  )
  if (point === null) return { status: 'nothing' }
  const { providerId, model } = agent.model
  const windowTokens = deps.windowOf({ providerId, model })
  return { entries, point, target: { providerId, model, windowTokens } }
}

/** Whether a turn of this session waits or runs, or another summary of it is being made. */
const isBusy = (sqlite: DatabaseSync, { agentId, sessionId }: SessionKey): boolean =>
  sqlite
    .prepare(
      `SELECT 1 FROM runs WHERE profile = ?1 AND session_id = ?2
         AND status IN ('queued', 'running', 'waiting_for_approval')
       UNION ALL
       SELECT 1 FROM score_sessions s JOIN message_runs m ON m.room_id = s.room_id AND m.agent_id = s.agent_id
       WHERE s.agent_id = ?1 AND s.session_id = ?2 AND m.state IN ('pending', 'active')
         AND COALESCE(m.job_id, (SELECT id FROM jobs WHERE room_id = m.room_id AND is_default = 1)) = s.job_id
       LIMIT 1`,
    )
    .get(agentId, sessionId) !== undefined

async function play(
  deps: CompactDeps,
  ask: CompactAsk,
  runId: string,
  plan: Plan,
  signal: AbortSignal,
): Promise<CompactSessionResult> {
  const { entries, point } = plan
  const made = await write(deps, ask, runId, plan, signal)
  // Before the end is stored: whoever waits for a place looks for one as soon as a run is over.
  deps.places.give(runId)
  if (signal.aborted) {
    await endRun(deps, runId, { status: 'interrupted', code: 'interrupted' }, signal)
    return failed('compact_failed')
  }
  if (!made.ok) {
    await endRun(deps, runId, { status: 'failed', code: made.code }, signal)
    return failed('compact_failed')
  }
  const kept = entries.filter((entry) => entry.standsFor === undefined && entry.seq > point)
  const before = sizeOf(entries)
  const after = sizeOf([summaryEntry(0, made.text, 0), ...kept])
  // Longer than what it stands for: then the turns themselves are better.
  if (after.tokens >= before.tokens) {
    await endRun(deps, runId, { status: 'completed', code: null }, signal)
    return { status: 'nothing' }
  }
  // In the write that ends the run: there is never a summary of a run that was cut off, or a good run without its summary.
  const { agentId, sessionId } = ask
  const summary = { session: { agentId, sessionId }, runId, turnId: null, coversTo: point }
  const stored = await endRun(
    deps,
    runId,
    { status: 'completed', code: null },
    signal,
    ({ sqlite, now }) =>
      !runLifecycle.isTerminal(readRun(sqlite, runId).status) &&
      addSummary(sqlite, { ...summary, text: made.text }, now),
  )
  if (stored) return { status: 'compacted', before, after, summary: made.text }
  await endRun(deps, runId, { status: 'failed', code: null }, signal)
  return failed('compact_failed')
}

/** The calls. It stores nothing but them. */
async function write(
  deps: CompactDeps,
  ask: CompactAsk,
  runId: string,
  { entries, point, target }: Plan,
  signal: AbortSignal,
): Promise<{ ok: true; text: string } | { ok: false; code: RunEnd['code'] }> {
  // The turn is only named in entries of a turn, and no such entry is made here.
  const store = createTurnStore(deps, { ...ask, runId, turnId: '' })
  try {
    const provider = deps.provider(target.providerId)
    const spend = () => Promise.resolve(deps.db.read((sqlite) => spendOfJob(sqlite, ask)))
    const made = await compactSession(
      { entries, coversTo: point, target, signal },
      { provider, store: { ...store, spend }, clock: deps.clock },
    )
    await store.close()
    return made
  } catch (error) {
    await store.close().catch(() => undefined)
    if (error instanceof TurnError) return { ok: false, code: error.code }
    if (!signal.aborted) deps.onError(error)
    return { ok: false, code: null }
  }
}

/**
 * `spendState` for a run without a message. The job's stored total has only the runs with one, so what summaries like this
 * one cost is added to it.
 */
function spendOfJob(
  sqlite: DatabaseSync,
  { agentId, sessionId }: SessionKey,
): 'ok' | 'over' | 'unknown' {
  const job = sqlite
    .prepare(
      `SELECT j.id, j.spend_cap_usd AS cap, j.spent_nanos AS spent, COALESCE(j.cost_unknown_accepted_at, '') AS accepted,
         EXISTS (SELECT 1 FROM message_runs m WHERE m.job_id = j.id
                 AND m.cost_unknown_at > COALESCE(j.cost_unknown_accepted_at, '')) AS unknown
       FROM score_sessions s JOIN jobs j ON j.id = s.job_id WHERE s.agent_id = ? AND s.session_id = ?`,
    )
    .get(agentId, sessionId) as
    { id: string; cap: number | null; spent: number; accepted: string; unknown: number } | undefined
  if (!job || job.cap === null) return 'ok'
  const byHand = sqlite
    .prepare(
      `SELECT COALESCE(SUM(CAST(ROUND(c.cost_usd * 1e9) AS INTEGER)), 0) AS nanos,
         TOTAL(c.outcome NOT IN ('rejected', 'started') AND c.cost_usd IS NULL AND c.ended_at > ?) AS unknown_calls
       FROM score_sessions s JOIN runs r ON r.profile = s.agent_id AND r.session_id = s.session_id
       JOIN model_calls c ON c.run_id = r.id
       WHERE s.job_id = ? AND r.runtime = 'score' AND r.score_turn_id IS NULL`,
    )
    .get(job.accepted, job.id) as { nanos: number; unknown_calls: number }
  if (job.spent + byHand.nanos >= job.cap * 1e9) return 'over'
  return job.unknown || byHand.unknown_calls > 0 ? 'unknown' : 'ok'
}

class NotStored extends Error {}

/**
 * Ends the run. `also` is written together with the end, or neither is: when it answers false, nothing was stored and the run
 * is still open. True only when this very call stored it.
 */
async function endRun(
  deps: CompactDeps,
  runId: string,
  end: Omit<RunEnd, 'leftOutTurns'>,
  signal: AbortSignal,
  also: (context: ApplyContext) => boolean = () => true,
): Promise<boolean> {
  for (const wait of [...FINISH_RETRY_MS, null]) {
    let stored = false
    try {
      await finishRun(
        {
          submit: (observation) =>
            deps.ingest.submit({
              ...observation,
              apply(context) {
                if (!also(context)) throw new NotStored()
                stored = true
                return observation.apply(context)
              },
            }),
        },
        runId,
        { ...end, leftOutTurns: 0 },
      )
      return stored
    } catch (error) {
      if (error instanceof NotStored) return false
      deps.onError(error)
      if (wait === null || signal.aborted) return false
      await deps.clock.sleep(wait, signal).catch(() => undefined)
    }
  }
  return false
}

/**
 * The text of a summary that a turn made by itself, from its event: the event has none. Null for the answer to a person's
 * request, and once the summary was taken back.
 */
export function summaryOfTurn(
  sqlite: DatabaseSync,
  { commandId, agentId, sessionId }: Pick<SessionCompacted, 'commandId' | 'agentId' | 'sessionId'>,
): string | null {
  const [, runId, covers] = /^score:(.+):(\d+)$/.exec(commandId) ?? []
  if (runId === undefined || covers === undefined) return null
  const row = sqlite
    .prepare(
      `SELECT json_extract(parts, '$[0].text') AS text FROM score_entries
       WHERE agent_id = ? AND session_id = ? AND run_id = ? AND role = 'summary' AND covers_to = ? AND rewound_at IS NULL`,
    )
    .get(agentId, sessionId, runId, Number(covers)) as { text: string } | undefined
  return row?.text ?? null
}
