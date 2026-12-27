import {
  AgentDetailSchema,
  AgentSummarySchema,
  TaskDetailSchema,
  type AgentSummary,
} from '@score/contract'
import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import type { ScoreDb } from '../db/index.ts'
import type { Orchestrator } from '../domain/orchestration/executor.ts'
import { agentPausedAt } from '../domain/agent-lifecycle.ts'
import { readAgent, reconcileAgents } from '../domain/agents.ts'
import { taskStatus } from '../domain/briefs.ts'
import { HttpError } from '../errors.ts'
import type { EnginePort } from '../engines/registry.ts'
import type { Ingest } from '../hub/ingest.ts'
import { requestIdempotency } from './idempotency.ts'
import { holdable, recordHolds } from '../domain/holds.ts'
import type { PauseGuard } from './pause-guard.ts'
import type { TaskHolds } from './task-holds.ts'

const ParamsSchema = z.object({ agentId: z.string().min(1).max(256) })
const DetailRow = z.object({ detail: z.string() })

export interface AgentPauseDeps {
  db: ScoreDb
  ingest: Ingest
  port: EnginePort
  holds: TaskHolds
  dispatch?: () => void
  clock?: () => number
  orchestrator?: Pick<Orchestrator, 'recordHold'> & Partial<Pick<Orchestrator, 'admissionChanged'>>
}
/** The agent as it is now, and the tasks that didn't follow: not held by a Pause, not let go by a Resume. */
export interface PausedAgent {
  agent: AgentSummary
  failed: string[]
}
export type AgentPause = ReturnType<typeof createAgentPause>

// Pause <agent> (H): same semantics as pausing a brief. It cannot suspend a running Hermes turn; it holds Score's
// dispatch queue for the agent and parks the agent's not-started Kanban tasks. Resume unparks only those.
// The page and a linked phone (decision 235) both come here.
export function createAgentPause(deps: AgentPauseDeps) {
  const { db, ingest, port, holds, dispatch, orchestrator } = deps

  // Re-reading the agents re-applies the pause overlay, so the status flips and agent.updated goes out.
  async function refresh(agentId: string): Promise<AgentSummary> {
    const details = z.array(AgentDetailSchema).parse(await port.engines.listAgentDetails())
    await reconcileAgents(ingest, details)
    const agent = db.read((sqlite) => readAgent(sqlite, agentId))
    if (!agent) throw new HttpError(404, 'not_found', 'Couldn’t find that agent.')
    return AgentSummarySchema.parse(agent)
  }

  const isPaused = (agentId: string) => db.read((sqlite) => agentPausedAt(sqlite, agentId) !== null)

  /** Journaled first: an orchestration's admissions depend on this hold (fix-h item 2). */
  async function change(
    agentId: string,
    action: 'set' | 'lift',
    guard: PauseGuard | undefined,
    write: (sqlite: DatabaseSync, now: string) => void,
  ): Promise<void> {
    if (guard) db.read(guard.still)
    orchestrator?.recordHold({ kind: 'agent', agentId }, action)
    try {
      await ingest.submit({
        source: 'agent-pause',
        identity: randomUUID(),
        apply({ sqlite, now }) {
          guard?.still(sqlite)
          write(sqlite, now)
          guard?.done(sqlite, now)
          return []
        },
      })
    } catch (error) {
      // Nothing was written, so the journal says again what is so.
      orchestrator?.recordHold({ kind: 'agent', agentId }, isPaused(agentId) ? 'set' : 'lift')
      throw error
    }
  }

  return {
    async pause(agentId: string, guard?: PauseGuard): Promise<PausedAgent> {
      await refresh(agentId)
      await change(agentId, 'set', guard, (sqlite, now) => {
        if (agentPausedAt(sqlite, agentId) === null)
          sqlite
            .prepare('INSERT INTO agent_pauses (agent_id, paused_at) VALUES (?, ?)')
            .run(agentId, now)
        // Intent is written before Hermes is touched, so a crash or a refusal is retried, never forgotten.
        recordHolds(
          sqlite,
          { kind: 'agent', id: agentId },
          z
            .array(DetailRow)
            .parse(sqlite.prepare('SELECT detail FROM task_projections').all())
            .map((row) => TaskDetailSchema.parse(JSON.parse(row.detail)))
            .filter(
              (task) => task.assignee === agentId && holdable(sqlite, task.id, taskStatus(task)),
            )
            .map((task) => task.id),
          now,
        )
      })
      const failed = await holds.apply({ kind: 'agent', id: agentId }, () => isPaused(agentId))
      return { agent: await refresh(agentId), failed }
    },

    async resume(agentId: string, guard?: PauseGuard): Promise<PausedAgent> {
      await refresh(agentId)
      await change(
        agentId,
        'lift',
        guard,
        (sqlite) => void sqlite.prepare('DELETE FROM agent_pauses WHERE agent_id = ?').run(agentId),
      )
      await orchestrator?.admissionChanged?.()
      dispatch?.()
      const failed = await holds.release({ kind: 'agent', id: agentId })
      return { agent: await refresh(agentId), failed }
    },
  }
}

/** Answers what pauses, for the phones. */
export function registerAgentPauseRoutes(app: FastifyInstance, deps: AgentPauseDeps): AgentPause {
  const receipts = requestIdempotency(deps.db, deps.clock ?? Date.now)
  const mutation = {
    preHandler: [humanGuard(app.pairing), receipts.preHandler],
    onSend: receipts.onSend,
  }
  const pauses = createAgentPause(deps)
  const all = ({ agent, failed }: PausedAgent, message: string) => {
    if (failed.length) throw new HttpError(502, 'hermes_unavailable', message, { taskIds: failed })
    return agent
  }
  app.post('/api/agents/:agentId/pause', mutation, async (request) =>
    all(
      await pauses.pause(ParamsSchema.parse(request.params).agentId),
      'Paused, but some tasks couldn’t be held. Try Pause again.',
    ),
  )
  app.post('/api/agents/:agentId/resume', mutation, async (request) =>
    all(
      await pauses.resume(ParamsSchema.parse(request.params).agentId),
      'Resumed, but some tasks couldn’t be unblocked. Try Resume again.',
    ),
  )
  return pauses
}
