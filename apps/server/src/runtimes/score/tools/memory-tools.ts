import type { DatabaseSync } from 'node:sqlite'
import { outsideReached } from '../../../domain/connector-sign-in/strangers.ts'
import { capabilitiesOf } from '../../../engines/engine-of.ts'
import type { OwnTool } from '../tool-specs.ts'
import { take } from './allowed.ts'
import { parametersOf } from './checked-arguments.ts'
import type { GateFacts } from './gate-rules.ts'
import { memoryRefusal, SUGGESTED } from './memory-rights.ts'
import {
  createMemoryWork,
  FORGET_TOOL,
  MEMORY_TOOLS,
  RECALL_TOOL,
  type MemoryToolName,
} from './memory-work.ts'
import { REMEMBER_TOOL } from './names.ts'
import { ownCaller } from './own-tools.ts'
import type { ToolRunner } from './types.ts'

// What a Score agent writes into its own memory. Whose memory it is comes from the run's row, never from the model.

const specOf = (name: MemoryToolName): OwnTool => {
  const { description, input } = MEMORY_TOOLS[name]
  return { name, description, parameters: parametersOf(input) }
}
const WRITES: readonly OwnTool[] = [specOf(REMEMBER_TOOL), specOf(FORGET_TOOL)]
const READS: readonly OwnTool[] = [specOf(RECALL_TOOL)]
const WRITE_NAMES: readonly string[] = WRITES.map(({ name }) => name)
export const MEMORY_TOOL_NAMES: readonly string[] = [...WRITE_NAMES, RECALL_TOOL]

/** Null: this open turn may write. */
const refusalFor = (sqlite: DatabaseSync, run: { agentId: string; runId: string }) =>
  memoryRefusal(sqlite, run, ownCaller(sqlite, run)?.jobId ?? null)

/** For the gate, which knows the agent only; the runner looks at the turn itself. Null: not one of these tools. */
export const memoryRight = (
  sqlite: DatabaseSync,
  agentId: string,
  name: string,
): GateFacts['own'] =>
  !MEMORY_TOOL_NAMES.includes(name)
    ? null
    : capabilitiesOf(sqlite, agentId)?.memory
      ? 'allowed'
      : 'not_allowed'

/** The tools this turn has. A helper works inside its parent's run, so whoever starts one says so. */
export const memorySpecs = (
  sqlite: DatabaseSync,
  run: { agentId: string; runId: string; helper?: boolean },
): readonly OwnTool[] =>
  run.helper || !capabilitiesOf(sqlite, run.agentId)?.memory
    ? []
    : refusalFor(sqlite, run) === null
      ? [...WRITES, ...READS]
      : ownCaller(sqlite, run)
        ? READS
        : []

const writesOf = (sqlite: DatabaseSync, runId: string): number =>
  (
    sqlite
      .prepare(
        `SELECT COUNT(*) AS writes FROM tool_calls
         WHERE run_id = ? AND status = 'ok' AND tool IN (SELECT value FROM json_each(?))`,
      )
      .get(runId, JSON.stringify(WRITE_NAMES)) as { writes: number }
  ).writes

export function createMemoryTools(deps: Parameters<typeof createMemoryWork>[0]): ToolRunner {
  const work = createMemoryWork(deps)
  return {
    async run(allowed, signal) {
      const call = take(allowed)
      if (call.tool !== 'own' || !MEMORY_TOOL_NAMES.includes(call.name))
        throw new Error('This runner is for memory only')
      const run = { agentId: allowed.agentId, runId: allowed.runId }
      return await work.run(
        {
          ...run,
          jobOf: (sqlite) => ownCaller(sqlite, run)?.jobId ?? null,
          refusal: (sqlite) => refusalFor(sqlite, run),
          writes: (sqlite) => writesOf(sqlite, run.runId),
          waits: (sqlite, jobId) => (outsideReached(sqlite, { jobId }) ? SUGGESTED : null),
        },
        call.name as MemoryToolName,
        call.args,
        signal,
      )
    },
  }
}
