import { AgentContextSchema, AgentSummarySchema, type AgentContext } from '@score/contract'
import type { FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { ScoreDb } from '../db/index.ts'
import { sessionTotals } from '../domain/coding-session.ts'
import { createPriceStore } from '../domain/prices/store.ts'
import { getScoreAgent, type ScoreAgentRow } from '../domain/score-agents/store.ts'
import { isCodingRuntime } from '../engines/engine-of.ts'
import { HttpError } from '../errors.ts'
import type { EnginePort } from '../engines/registry.ts'
import { getCodingAgent } from '../runtimes/coding/store.ts'

const ParamsSchema = z.object({ agentId: z.string().min(1).max(256) })
const RowSchema = z.object({
  id: z.string(),
  ...{ model: z.string().nullable(), runtime: z.string(), session_id: z.string().nullable() },
  input_tokens: z.int().nonnegative().nullable(),
  output_tokens: z.int().nonnegative().nullable(),
  cost_usd: z.number().nonnegative().nullable(),
})

// Usage of the agent's latest run that reported any (PLAN 5.25), for the Chat context meter and /usage. The window comes
// from Hermes's model options for its own agents, and for Score's from its price list, the provider's own list or the person's
// word. A coding program doesn't say it. Null where nobody did: the page then says "not known".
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
  // Of an agent Score keeps itself nothing is asked of Hermes: it may be gone, and it knows nothing of the agent.
  const kept = getScoreAgent(db.sqlite, agentId)
  const program = kept ? null : getCodingAgent(db.sqlite, agentId)
  const agentModel = kept
    ? kept.model.model
    : program
      ? program.model
      : await hermesModel(port, agentId)
  const row = RowSchema.nullish().parse(
    db.sqlite
      .prepare(
        `SELECT id, model, runtime, session_id, input_tokens, output_tokens, cost_usd FROM runs
           WHERE profile = ? AND input_tokens IS NOT NULL AND output_tokens IS NOT NULL
             -- A summary that a person asked for is no answer of the agent.
             AND NOT (runtime = 'score' AND score_turn_id IS NULL)
           ORDER BY started_at DESC, id DESC LIMIT 1`,
      )
      .get(agentId),
  )
  const model = row?.model ?? agentModel
  let contextLength: number | null = null
  if (model && kept) contextLength = windowFor(db, kept, model, row?.id ?? null)
  else if (model && !program) {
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

async function hermesModel(port: EnginePort, agentId: string): Promise<string | null> {
  const agents = z.array(AgentSummarySchema).parse(await port.engines.listAgents())
  const agent = agents.find((item) => item.id === agentId)
  if (!agent) throw new HttpError(404, 'not_found', 'Couldn’t find that agent.')
  return agent.model?.id ?? null
}

/**
 * How much `model` takes at the endpoint it ran on; null when nobody said it. The endpoint is the one of the run's own call,
 * else the one the agent has that model from: the same name elsewhere can be cut shorter.
 */
function windowFor(
  db: ScoreDb,
  agent: Pick<ScoreAgentRow, 'model' | 'fallbacks'>,
  model: string,
  runId: string | null,
): number | null {
  const called = z
    .object({ provider_id: z.string() })
    .optional()
    .parse(
      db.sqlite
        .prepare(
          `SELECT provider_id FROM model_calls WHERE run_id = ? AND model = ? AND purpose = 'turn' ORDER BY n DESC LIMIT 1`,
        )
        .get(runId, model),
    )
  const providerId =
    called?.provider_id ??
    [agent.model, ...agent.fallbacks].find((choice) => choice.model === model)?.providerId
  return providerId === undefined ? null : createPriceStore(db).windowOf(providerId, model)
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
