import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { ScoreDb } from '../../../db/index.ts'
import { addNote, MEMORY_LIMITS, removeNote } from '../../../domain/score-agents/memory.ts'
import { NO_MEMORY, strangersReached } from '../../../domain/connector-sign-in/strangers.ts'
import { taskOfRun } from '../../../domain/score-tasks/belongs.ts'
import { isAgentMade } from '../../../domain/score-tasks/rows.ts'
import { capabilitiesOf } from '../../../engines/engine-of.ts'
import { HttpError } from '../../../errors.ts'
import type { OwnTool } from '../tool-specs.ts'
import { take } from './allowed.ts'
import { TURN_STOPPED } from './ask-person.ts'
import { checkedArguments, parametersOf } from './checked-arguments.ts'
import type { GateFacts } from './gate-rules.ts'
import { REMEMBER_TOOL } from './names.ts'
import { ownCaller } from './own-tools.ts'
import type { ToolResult, ToolRunner } from './types.ts'

// What an agent writes into its own memory. Whose memory it is comes from the run's row, never from the model.

/** Notes written and forgotten in one turn, together. */
export const MEMORY_WRITES_A_TURN = 10

const REMEMBER = z.strictObject({
  text: z
    .string()
    .describe(`One fact in a short sentence, at most ${MEMORY_LIMITS.entry} characters.`),
  about: z
    .enum(['work', 'person'])
    .describe('`person` for a fact about the person you work for, `work` for everything else.'),
})
const FORGET = z.strictObject({
  id: z.string().describe('The id of the note, as it stands in front of it: `m-…` or `u-…`.'),
})
const SPECS: readonly OwnTool[] = [
  {
    name: REMEMBER_TOOL,
    description:
      'Keeps a short note that you get again in every later chat. Use it for lasting facts: a decision, a preference, how something works here. Not for what only this chat needs, and never for a key or a password. The person sees every note and can delete it.',
    parameters: parametersOf(REMEMBER),
  },
  {
    name: 'forget',
    description: 'Deletes one of your notes that is wrong or no longer needed.',
    parameters: parametersOf(FORGET),
  },
]
export const MEMORY_TOOL_NAMES: readonly string[] = SPECS.map(({ name }) => name)

const JobSourceRow = z.object({
  sourced: z.int().transform((value) => value === 1),
  kind: z.string().nullable(),
  startedBy: z.string().nullable(),
})

const OUTSIDE = 'Memory can’t be written in this chat.'
const TOO_MANY = `Only ${MEMORY_WRITES_A_TURN} notes can be written or forgotten in one turn.`

/**
 * Null: this open turn may write. In a job that a trigger started, the text of strangers could write itself into every later
 * chat. A kind of source that isn't known here counts as one. So does a task that an agent made, or that builds on one: a
 * trigger's text may have made the agent do that.
 */
function refusalFor(sqlite: DatabaseSync, run: { agentId: string; runId: string }): string | null {
  const caller = ownCaller(sqlite, run)
  if (!caller) return TURN_STOPPED
  const job = JobSourceRow.parse(
    sqlite
      .prepare(
        `SELECT source IS NOT NULL AS sourced, json_extract(source, '$.kind') AS kind,
           json_extract(source, '$.triggerId') AS startedBy FROM jobs WHERE id = ?`,
      )
      .get(caller.jobId),
  )
  if (strangersReached(sqlite, { jobId: caller.jobId })) return NO_MEMORY
  if (job.sourced && job.kind !== 'schedule' && job.kind !== 'task') return OUTSIDE
  // A task in a Direct chat has no job of its own. The job of an earlier try still names its task.
  const task = taskOfRun(sqlite, run.runId) ?? (job.kind === 'task' ? (job.startedBy ?? '') : null)
  return task !== null && isAgentMade(sqlite, task) ? OUTSIDE : null
}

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
  !run.helper && capabilitiesOf(sqlite, run.agentId)?.memory && refusalFor(sqlite, run) === null
    ? SPECS
    : []

const writesOf = (sqlite: DatabaseSync, runId: string): number =>
  (
    sqlite
      .prepare(
        `SELECT COUNT(*) AS writes FROM tool_calls
         WHERE run_id = ? AND status = 'ok' AND tool IN (SELECT value FROM json_each(?))`,
      )
      .get(runId, JSON.stringify(MEMORY_TOOL_NAMES)) as { writes: number }
  ).writes

export function createMemoryTools(deps: {
  db: ScoreDb
  now(this: void): number
  /** `toolText` with the keys to remove. */
  toolText(this: void, bytes: Buffer): string
}): ToolRunner {
  const answer = (state: ToolResult['state'], text: string): ToolResult => ({
    state,
    text: deps.toolText(Buffer.from(text)),
  })
  return {
    async run(allowed, signal) {
      const call = take(allowed)
      if (call.tool !== 'own' || !MEMORY_TOOL_NAMES.includes(call.name))
        throw new Error('This runner is for memory only')
      const { agentId, runId } = allowed
      /** One transaction: the turn may end, and the person may write a note, at any other moment. */
      const write = (work: (sqlite: DatabaseSync, now: string) => ToolResult): ToolResult =>
        deps.db.tx((sqlite) => {
          const refusal = signal.aborted ? TURN_STOPPED : refusalFor(sqlite, { agentId, runId })
          if (refusal !== null) return answer('error', refusal)
          if (writesOf(sqlite, runId) >= MEMORY_WRITES_A_TURN) return answer('error', TOO_MANY)
          return work(sqlite, new Date(deps.now()).toISOString())
        })
      if (call.name === 'forget') {
        const checked = checkedArguments(FORGET, call.args)
        if (!checked.ok) return answer('error', checked.text)
        return write((sqlite, now) =>
          removeNote(sqlite, agentId, checked.args.id, now)
            ? answer('ok', 'Forgotten.')
            : answer('error', 'There is no such note.'),
        )
      }
      const checked = checkedArguments(REMEMBER, call.args)
      if (!checked.ok) return answer('error', checked.text)
      try {
        return write((sqlite, now) => {
          const by = { kind: 'agent', runId } as const
          return answer(
            'ok',
            `Noted (${addNote(sqlite, { agentId, by, ...checked.args }, now).id}).`,
          )
        })
      } catch (error) {
        if (error instanceof HttpError) return answer('error', error.message)
        throw error
      }
    },
  }
}
