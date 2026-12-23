import { z } from 'zod'

/** Known runtimes: every value a stored row may hold (RT.R1b). The list only grows; new work is checked with `EngineSchema`. */
export const RuntimeSchema = z.enum([
  'hermes',
  'claude-code',
  'codex',
  'antigravity',
  'opencode',
  'score',
])
export type Runtime = z.infer<typeof RuntimeSchema>
/** Offered engines: what an agent may run on in this version. */
export const EngineSchema = z.enum(['hermes', 'score', 'codex', 'claude-code', 'antigravity'])
export type Engine = z.infer<typeof EngineSchema>
/** Where a run's cost came from: the CLI/provider reported it, it is an API-price equivalent, or nothing says. */
export const CostKindSchema = z.enum(['reported', 'estimated', 'unknown'])
export type CostKind = z.infer<typeof CostKindSchema>
