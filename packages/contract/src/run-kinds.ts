import { z } from 'zod'
import { isPastProgram, PastProgramSchema, pastProgramRefusal } from './past-programs.ts'

/** Known runtimes: every value a stored row may hold (RT.R1b). The list only grows; new work is checked with `EngineSchema`. */
export const RuntimeSchema = z.enum([
  'hermes',
  'claude-code',
  'codex',
  ...PastProgramSchema.options,
  'opencode',
  'score',
])
export type Runtime = z.infer<typeof RuntimeSchema>
/** Offered engines: what an agent may run on in this version. */
export const EngineSchema = z.enum(['hermes', 'score', 'codex', 'claude-code'], {
  error: ({ input }) => pastProgramRefusal(input),
})
export type Engine = z.infer<typeof EngineSchema>
/** The engine in a stored agent or event, which may be from when a past program was one (RT.CC-10): none then. */
export const storedEngine = z.preprocess(
  (engine) => (isPastProgram(engine) ? null : engine),
  EngineSchema.nullable(),
)
/** Where a run's cost came from: the CLI/provider reported it, it is an API-price equivalent, or nothing says. */
export const CostKindSchema = z.enum(['reported', 'estimated', 'unknown'])
export type CostKind = z.infer<typeof CostKindSchema>
