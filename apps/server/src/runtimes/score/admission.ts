import type { DatabaseSync } from 'node:sqlite'
import { agentAdmits } from '../../domain/agent-lifecycle.ts'
import { runDraft } from '../../domain/engine/run-records.ts'
import { sessionFor } from '../../domain/job-sessions.ts'
import { attachRunMessage } from '../../domain/message-runs.ts'
import { getScoreAgent, profileTexts, type ScoreAgentRow } from '../../domain/score-agents/store.ts'
import type { AgentEngine } from '../../engines/registry.ts'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { redactKeys } from '../../redact-keys.ts'
import { ONLY_PICTURES, picturesOf } from './pictures.ts'
import { addEntry, upsertSession } from './transcript.ts'
import type { RunRef } from './turn-store.ts'
import type { ModelTarget, TurnSpec } from './types.ts'

export type StartRequest = Parameters<AgentEngine['startRun']>[0]

const refuse = (code: string, notice: string): never => {
  throw new HttpError(422, code, notice, { notice })
}

export function runOfTurn(sqlite: DatabaseSync, turnId: string): string | null {
  const row = sqlite.prepare('SELECT id FROM runs WHERE score_turn_id = ?').get(turnId) as
    { id: string } | undefined
  return row?.id ?? null
}

export interface Admissible {
  agent: ScoreAgentRow
  roomId: string
  jobId: string
}
/** Who answers, and where. Throws the sentence the chat shows when the turn can't be taken for good. */
export function admissible(
  sqlite: DatabaseSync,
  req: StartRequest,
  held: string | null,
): Admissible {
  if (held !== null) refuse('execution_frozen', held)
  const agent =
    getScoreAgent(sqlite, req.agentId) ??
    refuse('agent_removed', 'This agent was removed, so it can’t take new work.')
  if (!agentAdmits(sqlite, req.agentId))
    refuse('agent_not_ready', 'This agent isn’t ready for new work yet. Try again in a moment.')
  const room = sqlite
    .prepare(
      `SELECT r.id AS roomId, COALESCE(m.job_id, j.id) AS jobId
       FROM message_runs m JOIN rooms r ON r.id = m.room_id
       JOIN jobs j ON j.room_id = r.id AND j.is_default = 1
       WHERE m.turn_id = ? AND m.agent_id = ?
         AND (r.lead_agent_id = m.agent_id OR EXISTS (SELECT 1 FROM json_each(r.members) WHERE value = m.agent_id)
              -- The person chose the agents of a job; they may differ from the members of its room.
              OR EXISTS (SELECT 1 FROM orc_attempts a
                         WHERE a.id = m.orchestration_attempt_id AND a.agent_id = m.agent_id))`,
    )
    .get(req.turnId, req.agentId) as { roomId: string; jobId: string } | undefined
  if (picturesOf(sqlite, { turnId: req.turnId }) === 'only') refuse('only_pictures', ONLY_PICTURES)
  return {
    agent,
    ...(room ?? refuse('not_member', 'This agent isn’t in this room, so it can’t answer here.')),
  }
}

/** The agent's model, or the one asked for, then its fallbacks. */
function targetsOf(
  agent: ScoreAgentRow,
  req: StartRequest,
  windowOf: (target: { providerId: string; model: string }) => number | null,
): ModelTarget[] {
  const first = req.model
    ? { providerId: req.provider ?? agent.model.providerId, model: req.model }
    : agent.model
  const fallbacks = agent.fallbacks.filter(
    (target) => target.providerId !== first.providerId || target.model !== first.model,
  )
  return [first, ...fallbacks].map(({ providerId, model }) => ({
    providerId,
    model,
    windowTokens: windowOf({ providerId, model }),
  }))
}

/** What the turn runs on, read once: a change of the profile counts from the next turn. */
export function planTurn(
  sqlite: DatabaseSync,
  req: StartRequest,
  { agent, roomId, jobId }: Admissible,
  windowOf: (target: { providerId: string; model: string }) => number | null,
  run: { runId: string; signal: AbortSignal },
): { ref: RunRef; spec: TurnSpec } {
  const sessionId = req.sessionId ?? sessionFor(sqlite, { roomId, jobId, agentId: agent.id })
  const texts = profileTexts(sqlite, agent.id)
  return {
    ref: { agentId: agent.id, sessionId, runId: run.runId, turnId: req.turnId },
    spec: {
      runId: run.runId,
      turnId: req.turnId,
      // A key goes to no provider as text, whoever wrote it there.
      input: redactKeys(req.input),
      persona: redactKeys(texts.persona.text),
      instructions: redactKeys(texts.instructions.text),
      targets: targetsOf(agent, req, windowOf),
      effort: req.effort ?? agent.effort,
      signal: run.signal,
    },
  }
}

/** The run, its session, what the person said and the reply that will fill, together. Nothing when the turn has a run. */
export function admitTurn(
  sqlite: DatabaseSync,
  { ref, spec }: { ref: RunRef; spec: TurnSpec },
  { roomId, jobId }: Admissible,
  now: string,
): DomainEventDraft[] {
  // Never `queued`: a limit of the job takes every other state than `running` for a run that ended without a cost.
  const { changes } = sqlite
    .prepare(
      `INSERT INTO runs (id, profile, origin, score_turn_id, session_id, status, model, started_at, updated_at, runtime)
       VALUES (?, ?, 'score', ?, ?, 'running', ?, ?, ?, 'score') ON CONFLICT (score_turn_id) DO NOTHING`,
    )
    .run(ref.runId, ref.agentId, ref.turnId, ref.sessionId, spec.targets[0]!.model, now, now)
  if (!changes) return []
  upsertSession(sqlite, { ...ref, roomId, jobId }, now)
  addEntry(sqlite, { ...ref, role: 'user', text: spec.input }, now)
  return [runDraft(sqlite, ref.runId), ...attachRunMessage(sqlite, ref.turnId, ref.runId, now)]
}
