import { AgentContextSchema, AgentSummarySchema, type AgentContext } from '@score/contract'
import type { FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { ScoreDb } from '../db/index.ts'
import { sessionTotals } from '../domain/coding-session.ts'
import { isCodingRuntime } from '../engines/engine-of.ts'
import { HttpError } from '../errors.ts'
import type { EnginePort } from '../engines/registry.ts'

const ParamsSchema = z.object({ agentId: z.string().min(1).max(256) })
const RowSchema = z.object({
  ...{ model: z.string().nullable(), runtime: z.string(), session_id: z.string().nullable() },
  input_tokens: z.int().nonnegative().nullable(),
  output_tokens: z.int().nonnegative().nullable(),
  cost_usd: z.number().nonnegative().nullable(),
})

// Usage of the agent's latest run that reported any (PLAN 5.25), for the Chat context meter and /usage. The window comes
// from Hermes's model options when they carry one; otherwise the meter shows only what was used.
export function registerAgentContextRoutes(
  app: FastifyInstance,
  deps: { port: EnginePort; db: ScoreDb },
): void {
  app.get('/api/agents/:agentId/context', async (request): Promise<AgentContext> => {
    const { agentId } = ParamsSchema.parse(request.params)
    return readAgentContext(deps, agentId)
  })
}

/** The totals of the agent's latest run with usage (404 for an unknown agent); the meter's fallback too. */
export async function readAgentContext(
  deps: { port: EnginePort; db: ScoreDb },
  agentId: string,
): Promise<AgentContext> {
  const { port, db } = deps
  const agents = z.array(AgentSummarySchema).parse(await port.engines.listAgents())
  const agent = agents.find((item) => item.id === agentId)
  if (!agent) throw new HttpError(404, 'not_found', 'Couldn’t find that agent.')
  const row = RowSchema.nullish().parse(
    db.sqlite
      .prepare(
        `SELECT model, runtime, session_id, input_tokens, output_tokens, cost_usd FROM runs
           WHERE profile = ? AND input_tokens IS NOT NULL AND output_tokens IS NOT NULL
             -- A summary that a person asked for is no answer of the agent.
             AND NOT (runtime = 'score' AND score_turn_id IS NULL)
           ORDER BY started_at DESC, id DESC LIMIT 1`,
      )
      .get(agentId),
  )
  const model = row?.model ?? agent.model?.id ?? null
  let contextLength: number | null = null
  if (model) {
    const options = await port.listModels(model).catch(() => [])
    contextLength = options.find((item) => item.model === model)?.contextLength ?? null
  }
  // A coding program says what a turn or a session used in all, which is not how full its context is.
  const coding = row !== null && row !== undefined && isCodingRuntime(row.runtime)
  return AgentContextSchema.parse({
    model,
    tokens: row && !coding ? { input: row.input_tokens, output: row.output_tokens } : null,
    costUsd:
      (coding && row.session_id !== null
        ? sessionTotals(db.sqlite, row.runtime, row.session_id)?.costUsd
        : null) ??
      row?.cost_usd ??
      null,
    contextLength,
  })
}

/**
 * Changes with every entry of a Score agent's session and with every rewind, so a reading kept under it is never about another
 * text. The same for every session that isn't Score's own.
 */
export function scoreSessionStamp(
  sqlite: DatabaseSync,
  agentId: string,
  sessionId: string,
): string {
  const row = sqlite
    .prepare(
      `SELECT MAX(seq) AS seq, MAX(rewound_at) AS rewound FROM score_entries WHERE agent_id = ? AND session_id = ?`,
    )
    .get(agentId, sessionId) as { seq: number | null; rewound: string | null }
  return `${row.seq ?? 0}:${row.rewound ?? ''}`
}
