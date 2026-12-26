import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { checkText } from '../../mcp/handlers/limits.ts'
import type { Caller, HandlerDeps, OwnTool } from '../../mcp/handlers/types.ts'
import { redact } from '../../redact.ts'
import { outsideReached } from '../connector-sign-in/strangers.ts'
import { readTaskRow } from '../score-tasks/rows.ts'
import { moveTask } from '../score-tasks/store.ts'
import { passedBy } from './giver.ts'
import { homeChanged } from './main.ts'
import { homeTurn } from './passed.ts'
import { ANSWER, ASK_START } from './team-text.ts'

// What an agent can still do about work it gave out (RT.U5-6): answer a question of it, and show the person the card of one that
// waits once more. Neither starts anything the person hasn't started.

const ANSWER_BYTES = 4_000
const NOT_GIVEN = 'You gave out no such task here.'
const TaskId = z.string().min(1).max(256)

type Engine = Extract<Caller, { via: 'engine' }>
async function write(
  caller: Caller,
  { ingest }: Pick<HandlerDeps, 'ingest'>,
  apply: (sqlite: DatabaseSync, caller: Engine, now: string) => DomainEventDraft[],
): Promise<void> {
  if (caller.via !== 'engine') throw new HttpError(403, 'not_yours', NOT_GIVEN)
  await ingest.submit({
    source: 'task-actions',
    identity: randomUUID(),
    apply({ sqlite, now }) {
      caller.assertOpen(sqlite)
      return apply(sqlite, caller, now)
    },
  })
}
const jobOf = (sqlite: DatabaseSync, { runId, agentId }: Engine) =>
  sqlite
    .prepare(
      "SELECT job_id AS id FROM message_runs WHERE run_id = ? AND agent_id = ? AND state = 'active'",
    )
    .get(runId, agentId)?.['id']

/** Whether a question of work that this agent gave out is with it now; only then it has the tool. */
export const isAsked = (sqlite: DatabaseSync, agentId: string): boolean =>
  sqlite
    .prepare(
      'SELECT 1 FROM passed_tasks p JOIN score_tasks t ON t.id = p.task_id WHERE p.agent_id = ? AND t.asks_giver = 1 LIMIT 1',
    )
    .get(agentId) !== undefined

const answer: OwnTool<{ taskId: string; answer: string }> = {
  ...{ name: ANSWER, writes: true },
  description:
    'Answer the question of a task you gave out, only with what you know from this chat. The task then goes on. Don’t guess: when you don’t answer, Score asks the person.',
  input: { taskId: TaskId, answer: z.string().trim().min(1).max(ANSWER_BYTES) },
  async run(caller, { taskId, answer: text }, deps) {
    checkText(text, ANSWER_BYTES)
    await write(caller, deps, (sqlite, { agentId, runId }, now) => {
      const passed = passedBy(sqlite, taskId)
      const task = readTaskRow(sqlite, taskId)
      if (passed?.agentId !== agentId || passed.jobId !== jobOf(sqlite, caller as Engine) || !task)
        throw new HttpError(404, 'not_found', NOT_GIVEN)
      if (!task.asks_giver)
        throw new HttpError(409, 'conflict', 'It doesn’t ask you any more. The person decides.')
      // They could be what answers, and the answer makes the work go on.
      if (outsideReached(sqlite, { runId }))
        throw new HttpError(
          403,
          'strangers',
          'This chat holds words from the web, mail or other text of strangers by now, so the person answers this one.',
        )
      return moveTask(sqlite, taskId, 'answer', now, { text: redact(text), author: agentId }).drafts
    })
    return { ok: true, next: 'The task goes on. You get the result here in a later turn.' }
  },
}

const askStart: OwnTool<{ taskId: string }> = {
  ...{ name: ASK_START, writes: true },
  description:
    'Ask the person to start a task you gave out that waits for their Start: they get its card again, here and now. It starts nothing itself; only their press does.',
  input: { taskId: TaskId },
  async run(caller, { taskId }, deps) {
    await write(caller, deps, (sqlite, engine) => {
      const turn = homeTurn(sqlite, engine)
      const task = readTaskRow(sqlite, taskId)
      if (!turn || passedBy(sqlite, taskId)?.agentId !== engine.agentId || !task)
        throw new HttpError(404, 'not_found', NOT_GIVEN)
      if (task.asks_start === null || !['todo', 'scheduled'].includes(task.status))
        throw new HttpError(409, 'conflict', 'This task doesn’t wait for a Start. Look at it in the list of tasks.') // prettier-ignore
      // Its card, and what comes of it, belong to this chat from now on.
      sqlite
        .prepare(
          'UPDATE passed_tasks SET room_id = ?, job_id = ?, chain_id = ?, message_id = ? WHERE task_id = ?',
        )
        .run(turn.roomId, turn.jobId, turn.chainId, turn.messageId, taskId)
      return [homeChanged(sqlite)]
    })
    return {
      ok: true,
      next: 'The person sees the card again. Nothing has started: it runs when they press Start.',
    }
  },
}

export const GIVEN_TOOLS: readonly OwnTool[] = [answer as OwnTool, askStart as OwnTool]
