import type { DatabaseSync } from 'node:sqlite'
import type { z } from 'zod'
import type { Apps } from '../../apps/apps.ts'
import type { ScoreDb } from '../../db/index.ts'
import type { Boards } from '../../domain/boards/boards.ts'
import type { Orchestrator } from '../../domain/orchestration/executor.ts'
import type { TellPhone } from '../../domain/telling/phone.ts'
import type { EnginePort } from '../../engines/registry.ts'
import type { Ingest } from '../../hub/ingest.ts'
import type { KnowledgeAgentApi } from '../../knowledge/agent-api.ts'
import type { McpAccessStore } from '../access.ts'

export interface HandlerDeps {
  db: ScoreDb
  access: McpAccessStore
  ingest: Pick<Ingest, 'submit'>
  port: Pick<EnginePort, 'taskAction'>
  knowledge?: KnowledgeAgentApi
  /** The orchestration executor (PLAN 7.5a); without it the `orch.*` tools are not offered. */
  orchestrator?: Pick<Orchestrator, 'handleTool'>
  /** Without it the `boards.*` tools are not offered. */
  boards?: Pick<Boards, 'list' | 'read' | 'draw'>
  /** Without it the `apps.*` tools are not offered. */
  apps?: {
    store: Pick<Apps, 'list' | 'read' | 'page' | 'data' | 'renew' | 'propose'>
    /** What an agent is told about writing an app. */
    guide: string
  }
  /** The way to the person's Telegram. Without it `person.tell` is not offered. */
  phone?: TellPhone
  clock?: () => number
}

/** Who calls: fixed by the way in (the token's agent, or the run of a Score agent), never by an argument. */
export type Caller =
  | { agentId: string; via: 'mcp' }
  /** The run that calls. `assertOpen` throws once its turn is stopped or over. */
  | {
      agentId: string
      via: 'engine'
      runId: string
      /** The model's reply that the call stands in: it was written before any answer to it. */
      reply: string
      assertOpen(sqlite: DatabaseSync): void
    }

/** One of Score's own tools. The way in checks the switches and the limits on requests before it calls `run`. */
export interface OwnTool<A = unknown> {
  name: string
  /** Needs the agent's writes switch. */
  writes: boolean
  description: string
  input: z.ZodRawShape
  run(caller: Caller, args: A, deps: HandlerDeps): Promise<unknown> | unknown
}
