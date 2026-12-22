import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { checkText } from '../../mcp/handlers/limits.ts'
import { assertMayWrite } from '../../mcp/handlers/rights.ts'
import type { Caller, OwnTool } from '../../mcp/handlers/types.ts'
import { redact } from '../../redact.ts'
import { taskOfRun } from './belongs.ts'
import type { TaskAnswer } from './ending.ts'
import { BLOCK, FINISH } from './opening.ts'
import { readTaskRow } from './rows.ts'
import { noteWork } from './store.ts'

// `tasks.finish` and `tasks.block` (RT.R5-5): the agent that does a task says how it ends. Which task, comes from the run;
// there is no id to pass. The answer is only noted: the task ends when its work is quiet (`ending.ts`).

const TEXT_BYTES = 4_000
const NOT_YOURS = 'This isn’t your task.'

const RunSchema = z.object({ id: z.string(), profile: z.string() })
const OPEN = "status IN ('queued', 'running', 'waiting_for_approval')"

/**
 * The run that calls. The engine names it. An MCP client is known by its agent alone: then it is the agent's only open run,
 * and nobody's when it has two, because the other one may be ordinary talk.
 */
function callingRun(sqlite: DatabaseSync, agentId: string, runId: string | undefined) {
  const runs = z
    .array(RunSchema)
    .parse(
      sqlite
        .prepare(
          `SELECT id, profile FROM runs WHERE profile = ?1 AND (?2 IS NULL OR id = ?2) AND ${OPEN} LIMIT 2`,
        )
        .all(agentId, runId ?? null),
    )
  return runs.length === 1 ? runs[0]!.id : null
}

/** Notes what the agent said about the task its run works on; the last word counts. */
export function noteAnswer(
  sqlite: DatabaseSync,
  { agentId, runId }: { agentId: string; runId?: string | undefined },
  answer: TaskAnswer,
  now: string,
): DomainEventDraft[] {
  const run = callingRun(sqlite, agentId, runId)
  const id = run === null ? null : taskOfRun(sqlite, run)
  const task = id === null ? undefined : readTaskRow(sqlite, id)
  if (task?.status !== 'running' || task.assignee !== agentId)
    throw new HttpError(403, 'not_your_task', NOT_YOURS)
  return noteWork(sqlite, task.id, { answer: { ...answer, text: redact(answer.text) } }, now).drafts
}

/** `Caller` of the engine has no run yet (`mcp/handlers/types.ts`); until it has, it is found as an MCP client's is. */
const runOf = (caller: Caller): string | undefined => (caller as { runId?: string }).runId

function ending<K extends string>(
  name: string,
  kind: TaskAnswer['kind'],
  key: K,
  description: string,
): OwnTool<Record<K, string>> {
  return {
    ...{ name, writes: true, description },
    input: { [key]: z.string().trim().min(1).max(TEXT_BYTES) },
    async run(caller, args, { ingest }) {
      const text = args[key]
      checkText(text, TEXT_BYTES)
      await ingest.submit({
        source: 'task-actions',
        identity: randomUUID(),
        apply({ sqlite, now }) {
          assertMayWrite(sqlite, caller)
          return noteAnswer(
            sqlite,
            { agentId: caller.agentId, runId: runOf(caller) },
            { kind, text },
            now,
          )
        },
      })
      return { ok: true }
    },
  }
}

const finish = ending(
  FINISH,
  'finish',
  'result',
  'Say that the task you are working on is done, with a short result. It ends when your work is quiet; calling again replaces what you said.',
)
const block = ending(
  BLOCK,
  'block',
  'reason',
  'Say that you can’t go on with the task you are working on, and what you need from the person. It ends when your work is quiet; calling again replaces what you said.',
)

export const TASK_END_TOOLS: readonly OwnTool[] = [finish as OwnTool, block as OwnTool]
