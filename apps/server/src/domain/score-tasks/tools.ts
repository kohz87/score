import { randomUUID } from 'node:crypto'
import { CHOICE_CHARS, MAX_CHOICES, TaskOutcomeSchema, type TaskOutcome } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { checkText } from '../../mcp/handlers/limits.ts'
import { assertMayWrite } from '../../mcp/handlers/rights.ts'
import type { Caller, HandlerDeps, OwnTool } from '../../mcp/handlers/types.ts'
import { redact } from '../../redact.ts'
import { taskOfRun } from './belongs.ts'
import type { TaskAnswer } from './ending.ts'
import { outstanding } from './given-work.ts'
import { cleanChoices } from './last-line.ts'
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
  const out = answer.kind === 'finish' && !answer.withoutWaiting ? outstanding(sqlite, task) : []
  if (out.length)
    throw new HttpError(
      409,
      'work_out',
      `The work you gave out hasn’t come back yet: ${out.join(', ')}. End your turn; you get what came of it here in a later one. If your task doesn’t need it, call this again with withoutWaiting.`,
    )
  const { choices } = answer
  const clean = {
    ...answer,
    text: redact(answer.text),
    ...(choices ? { choices: choices.map(redact) } : {}),
  }
  return noteWork(sqlite, task.id, { answer: clean }, now).drafts
}

/** `Caller` of the engine has no run yet (`mcp/handlers/types.ts`); until it has, it is found as an MCP client's is. */
const runOf = (caller: Caller): string | undefined => (caller as { runId?: string }).runId

/** Notes what the agent of this turn says about its task, in one write of its own. */
async function said(
  caller: Caller,
  { ingest }: Pick<HandlerDeps, 'ingest'>,
  answer: TaskAnswer,
): Promise<{ ok: true }> {
  for (const text of [answer.text, ...(answer.choices ?? [])]) checkText(text, TEXT_BYTES)
  await ingest.submit({
    source: 'task-actions',
    identity: randomUUID(),
    apply({ sqlite, now }) {
      assertMayWrite(sqlite, caller)
      return noteAnswer(sqlite, { agentId: caller.agentId, runId: runOf(caller) }, answer, now)
    },
  })
  return { ok: true }
}

const Long = z.string().trim().min(1).max(TEXT_BYTES)

const finish: OwnTool<{
  result: string
  outcome: TaskOutcome
  withoutWaiting?: boolean | undefined
}> = {
  ...{ name: FINISH, writes: true },
  description:
    'Say how the task you are working on ended, with its result. `outcome`: "done" only when all of it is done as asked; "partly" when something is missing; "couldnt" when it could not be done. Say in `result` what came of it, and what is missing or why. While work you gave to others is still out, the task isn’t done: wait for it, or set `withoutWaiting` when the task doesn’t need it. It ends when your work is quiet; calling again replaces what you said.',
  input: {
    result: Long,
    outcome: TaskOutcomeSchema,
    withoutWaiting: z.boolean().optional(),
  },
  run: (caller, { result: text, outcome, withoutWaiting }, deps) =>
    said(caller, deps, { kind: 'finish', text, outcome, ...(withoutWaiting ? { withoutWaiting } : {}) }), // prettier-ignore
}

const block: OwnTool<{
  reason: string
  question?: string | undefined
  choices?: string[] | undefined
}> = {
  ...{ name: BLOCK, writes: true },
  description:
    'Say that you can’t go on with the task you are working on, and why. Put into `question` what you need to know, when an answer would let you go on; `choices`: answers to pick from. It ends when your work is quiet; calling again replaces what you said.',
  input: {
    reason: Long,
    question: Long.optional(),
    choices: z.array(z.string().trim().min(1).max(CHOICE_CHARS)).max(MAX_CHOICES).optional(),
  },
  run: (caller, { reason, question, choices }, deps) =>
    said(caller, deps, {
      kind: 'block',
      text: question === undefined || question === reason ? reason : `${reason}\n\n${question}`,
      ...(question === undefined ? {} : { question: true, choices: cleanChoices(choices ?? []) }),
    }),
}

export const TASK_END_TOOLS: readonly OwnTool[] = [finish as OwnTool, block as OwnTool]
