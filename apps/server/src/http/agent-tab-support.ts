import { AgentDetailSchema, AgentSummarySchema } from '@score/contract'
import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import type { ScoreDb } from '../db/index.ts'
import { readAgentStyle, storeAgent } from '../domain/agents.ts'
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
  async function announce(agentId: string) {
    if (!ingest)
      throw new HttpError(503, 'hermes_unavailable', 'Couldn’t read the agent data. Try again.')
    const detail = z
      .array(AgentDetailSchema)
      .parse(await port.engines.listAgentDetails())
      .find((agent) => agent.id === agentId)
    if (!detail) throw new HttpError(404, 'not_found', 'Couldn’t find that agent.')
    let stored = detail
    await ingest.submit({
      source: 'agent-tabs',
      identity: randomUUID(),
      apply({ sqlite }) {
        stored = AgentDetailSchema.parse({
          ...detail,
          style: readAgentStyle(sqlite, agentId) ?? detail.style,
        })
        storeAgent(sqlite, stored)
        return [{ type: 'agent.updated', data: AgentSummarySchema.parse(stored) }]
      },
    })
    return stored
  }
  return { mutation, announce }
}
