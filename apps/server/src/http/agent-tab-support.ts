import { AgentDetailSchema, AgentSummarySchema } from '@score/contract'
import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import type { ScoreDb } from '../db/index.ts'
import { applyLifecycle } from '../domain/agent-lifecycle.ts'
import { readAgentStyle, storeAgent } from '../domain/agents.ts'
import { providerRef } from '../domain/model-provider-ref.ts'
import { scoreAgentDetails } from '../domain/score-agents/detail.ts'
import { getScoreAgent } from '../domain/score-agents/store.ts'
import { isRemovedAgent } from '../engines/engine-of.ts'
import type { EnginePort } from '../engines/registry.ts'
import { HttpError } from '../errors.ts'
import type { Ingest } from '../hub/ingest.ts'
import { requestIdempotency } from './idempotency.ts'

export const AgentParams = z.object({ agentId: z.string().min(1).max(256) })

export type AgentTabSupport = ReturnType<typeof agentTabSupport>

/** What the routes of an agent's tabs share. Made once: a second one wouldn't see the first one's open requests. */
export function agentTabSupport(
  app: FastifyInstance,
  port: EnginePort,
  ingest?: Ingest,
  db?: ScoreDb,
  clock = Date.now,
) {
  const receipts = requestIdempotency(db, clock)
  const mutation = {
    preHandler: [humanGuard(app.pairing), receipts.preHandler],
    onSend: receipts.onSend,
  }
  /** A Score agent's own list answers for it, so a Hermes that is down or slow doesn't stand in the way. */
  const detailsFor = async (agentId: string): Promise<unknown> =>
    db && getScoreAgent(db.sqlite, agentId)
      ? scoreAgentDetails(db.sqlite, (id) => providerRef(db.sqlite, id)?.label ?? null)
      : port.engines.listAgentDetails()
  async function announce(agentId: string) {
    if (!ingest)
      throw new HttpError(503, 'hermes_unavailable', 'Couldn’t read the agent data. Try again.')
    const detail = z
      .array(AgentDetailSchema)
      .parse(await detailsFor(agentId))
      .find((agent) => agent.id === agentId)
    if (!detail) throw new HttpError(404, 'not_found', 'Couldn’t find that agent.')
    let stored = detail
    await ingest.submit({
      source: 'agent-tabs',
      identity: randomUUID(),
      apply({ sqlite }) {
        // Removed since the list was read: storing it would bring the agent back.
        if (isRemovedAgent(sqlite, agentId)) return []
        // With the name it was given and whether it is paused, as in every other event.
        stored = applyLifecycle(
          sqlite,
          AgentDetailSchema.parse({
            ...detail,
            style: readAgentStyle(sqlite, agentId) ?? detail.style,
          }),
        )
        storeAgent(sqlite, stored)
        return [{ type: 'agent.updated', data: AgentSummarySchema.parse(stored) }]
      },
    })
    return stored
  }
  return { mutation, announce, db, ingest, clock }
}
