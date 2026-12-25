import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { assertAgentAdmits } from '../../domain/agent-lifecycle.ts'
import { carryStrangers } from '../../domain/connector-sign-in/strangers.ts'
import { taskOfJob } from '../../domain/main-agent/giver.ts'
import { mayStart, nextOf, type Decided } from '../../domain/main-agent/may-start.ts'
import { assertNotFull, notePassed } from '../../domain/main-agent/passed.ts'
import { rulesFor } from '../../domain/main-agent/rules.ts'
import { roomMembers } from '../../domain/exchanges/actions.ts'
import { project, readTaskRow } from '../../domain/score-tasks/rows.ts'
import { createTask } from '../../domain/score-tasks/store.ts'
import { projectedTasks, taskSummary } from '../../domain/tasks.ts'
import { assertTakesTasks } from '../../engines/own-work.ts'
import { assertStartsUnwatched } from '../../engines/unwatched.ts'
import { HttpError } from '../../errors.ts'
import { redact } from '../../redact.ts'
import { checkText, MAX_LIST } from './limits.ts'
import { assertMayWrite } from './rights.ts'
import { START_HELP, START_INPUT, startsWhen, waitOf, type StartInput } from './start-input.ts'
import { reachedBy } from './stranger-words.ts'
import type { Caller, OwnTool } from './types.ts'

const COMMENT_BYTES = 1500
const VIA = '[via MCP]'

const list: OwnTool<{ limit?: number | undefined }> = {
  name: 'tasks.list',
  writes: false,
  description: 'List the Score tasks assigned to you or waiting for your review.',
  input: { limit: z.int().min(1).max(MAX_LIST).optional() },
  run: ({ agentId }, { limit }, { db, clock = Date.now }) =>
    db.read((sqlite) => ({
      tasks: projectedTasks(sqlite, clock())
        .filter((task) => task.assignee === agentId || task.reviewer === agentId)
        .map(taskSummary)
        .slice(0, limit ?? 20),
    })),
}

const comment: OwnTool<{ taskId: string; text: string }> = {
  name: 'tasks.comment',
  writes: true,
  description:
    'Add a comment to a Score task assigned to you or waiting for your review. The comment is tagged "via MCP".',
  input: {
    taskId: z.string().min(1).max(256),
    text: z.string().min(1).max(1500),
  },
  async run(caller, { taskId, text: body }, { db, access, port, clock = Date.now }) {
    const { agentId } = caller
    checkText(body, COMMENT_BYTES)
    const mine = db.read((sqlite) => {
      assertAgentAdmits(sqlite, agentId)
      if (caller.via === 'engine') caller.assertOpen(sqlite)
      return projectedTasks(sqlite, clock()).some(
        (task) => task.id === taskId && (task.assignee === agentId || task.reviewer === agentId),
      )
    })
    if (!mine) throw new HttpError(404, 'not_found', 'Couldn’t find that task.')
    const release = access.reservePost(agentId, 'tasks.comment')
    try {
      // The task's next opening has it: marked before it is written, so that it never stands there without its mark.
      db.tx((sqlite) => carryStrangers(sqlite, reachedBy(caller), { kind: 'task', id: taskId }))
      // Hermes records the comment's author as Score, so the tag says an agent wrote it.
      await port.taskAction({
        taskId,
        action: 'comment',
        text: caller.via === 'mcp' ? `${VIA} ${redact(body)}` : redact(body),
        author: agentId,
      })
    } catch (error) {
      release()
      throw error
    }
    return { ok: true }
  },
}

export const TITLE_BYTES = 1000
export const BODY_BYTES = 8000
/** New tasks of one agent in an hour. They are counted among its tasks, so there is nothing to reserve. */
export const TASKS_PER_HOUR = 20
const HOUR = 60 * 60 * 1000

const TurnSchema = z.object({
  roomId: z.string(),
  role: z.string(),
  leads: z.literal([0, 1]).transform((value) => value === 1),
  messageId: z.string(),
  chainId: z.string(),
  jobId: z.string().nullable(),
})
type Turn = z.infer<typeof TurnSchema>

/**
 * The chat turn the call comes from, and whether its agent leads an open job of its own there. The engine names the run; a
 * helper's run is no chat turn, so it has none. An MCP client is known by its agent alone: then it is the agent's only open
 * turn, and none when it has two.
 */
function turnOf(sqlite: DatabaseSync, caller: Caller): Turn | null {
  const runId = caller.via === 'engine' ? caller.runId : null
  const turns = sqlite
    .prepare(
      `SELECT m.room_id AS roomId, m.message_id AS messageId, m.chain_id AS chainId, m.job_id AS jobId, r.role, r.role != 'direct' AND r.lead_agent_id IS m.agent_id AND EXISTS (
           SELECT 1 FROM jobs j WHERE j.id = m.job_id AND j.is_default = 0 AND j.deleted_at IS NULL
             AND j.state IN ('open', 'working', 'waiting_on_you')) AS leads
       FROM message_runs m JOIN rooms r ON r.id = m.room_id
       WHERE m.agent_id = ?1 AND (?2 IS NULL OR m.run_id = ?2) AND m.state = 'active' AND m.purpose IS NULL LIMIT 2`,
    )
    .all(caller.agentId, runId)
  return turns.length === 1 ? TurnSchema.parse(turns[0]) : null
}

export function assertNotTooMany(sqlite: DatabaseSync, agentId: string, now: string): void {
  const { made } = z
    .object({ made: z.int() })
    .parse(
      sqlite
        .prepare(
          "SELECT count(*) AS made FROM score_tasks WHERE origin = 'agent' AND created_by = ? AND created_at > ?",
        )
        .get(agentId, new Date(Date.parse(now) - HOUR).toISOString()),
    )
  if (made >= TASKS_PER_HOUR)
    throw new HttpError(
      429,
      'rate_limited',
      `Too many tasks: the limit is ${TASKS_PER_HOUR} new ones per hour.`,
    )
}

/** A task tells its agent the title and result of the tasks before it, so only what the maker may know can be one. */
export function assertKnows(
  sqlite: DatabaseSync,
  agentId: string,
  turn: Pick<Turn, 'roomId'> | null,
  id: string,
): void {
  const task = readTaskRow(sqlite, id)
  const known =
    task &&
    (task.assignee === agentId ||
      (task.origin === 'agent' && task.created_by === agentId) ||
      (turn !== null && task.room_id === turn.roomId))
  if (!known) throw new HttpError(400, 'bad_request', 'Couldn’t find a task it should wait for.')
}

interface NewAgentTask extends StartInput {
  title: string
  body?: string | undefined
  assignee?: string | undefined
}
const create: OwnTool<NewAgentTask> = {
  name: 'tasks.create',
  writes: true,
  description:
    'Make a Score task for yourself or for another agent. One for an agent starts by itself when the person began the work you are doing; else, and after words from the web, mail or other text of strangers, it waits until they start it. The answer says which, and its result comes back to you in a later turn. ' +
    START_HELP,
  input: {
    title: z.string().trim().min(1).max(TITLE_BYTES),
    body: z.string().max(BODY_BYTES).optional(),
    assignee: z.string().min(1).max(64).optional(),
    ...START_INPUT,
  },
  async run(caller, { title, body, assignee, ...start }, { ingest }) {
    const { dependsOn = [] } = start
    const { agentId } = caller
    checkText(title, TITLE_BYTES)
    if (body !== undefined) checkText(body, BODY_BYTES)
    const made: {
      id: string
      key: string
      startsByItself: boolean
      startsWhen: string | null
      next: string
    }[] = []
    await ingest.submit({
      source: 'task-actions',
      identity: randomUUID(),
      apply({ sqlite, now }) {
        assertMayWrite(sqlite, caller)
        assertAgentAdmits(sqlite, agentId)
        assertNotTooMany(sqlite, agentId, now)
        if (assignee !== undefined) {
          if (!sqlite.prepare('SELECT 1 FROM agents_proj WHERE id = ?').get(assignee))
            throw new HttpError(400, 'bad_request', 'Couldn’t find that agent.')
          assertTakesTasks(sqlite, assignee)
        }
        const turn = turnOf(sqlite, caller)
        for (const id of dependsOn) assertKnows(sqlite, agentId, turn, id)
        // In the chat only when it can be done there; else it goes to the Direct chat of whoever does it.
        const here =
          turn !== null &&
          (assignee === undefined
            ? turn.role !== 'direct'
            : roomMembers(sqlite, turn.roomId).includes(assignee))
        // The main agent's own rule for giving work out: also a job it leads starts nothing by itself then.
        const rules = rulesFor(sqlite, agentId)
        const rule = rules?.give ?? 'do'
        if (rule === 'never')
          throw new HttpError(403, 'rule_never', 'The person’s rule is that you give out no work.')
        const leads = here && turn.leads
        // What comes back goes to a turn that can hear it: a Direct chat, or the work on a task. A lead sees its own chat.
        const onTask = turn?.jobId != null && taskOfJob(sqlite, turn.jobId)?.open === true
        const back = turn !== null && (onTask || turn.role === 'direct') ? turn : null
        const giver =
          back?.jobId != null && assignee !== undefined
            ? { ...back, jobId: back.jobId, agentId }
            : null
        if (giver) assertNotFull(sqlite, giver.chainId)
        const begins: Partial<Decided> =
          assignee === undefined
            ? {}
            : turn === null
              ? { asksStart: 'origin' }
              : mayStart(sqlite, { from: agentId, to: assignee, turn, who: reachedBy(caller), leads: leads && !onTask, after: dependsOn }) // prettier-ignore
        const { asksStart } = begins
        const wanted = assignee !== undefined && asksStart === undefined
        const { task, drafts } = createTask(
          sqlite,
          {
            ...{ title, body, assignee, dependsOn, createdBy: agentId, origin: 'agent', wanted },
            ...waitOf(start),
            ...(here ? { roomId: turn.roomId } : {}),
            ...begins,
          },
          now,
        )
        assertStartsUnwatched(sqlite, task.id)
        if (giver) notePassed(sqlite, task.id, giver, asksStart)
        carryStrangers(sqlite, reachedBy(caller), { kind: 'task', id: task.id })
        const when = startsWhen(task)
        const next =
          assignee === undefined
            ? 'Nobody does it yet: the person gives it to somebody.'
            : asksStart || giver
              ? nextOf(asksStart, when)
              : `It starts by itself${when === null ? '' : `, ${when}`}.`
        made.push({ id: task.id, key: task.key, startsByItself: wanted, startsWhen: when, next })
        // Once more, now that it is known where it was given: its card stands in that chat too.
        if (giver && asksStart) drafts.push(project(sqlite, task.id, now))
        return drafts
      },
    })
    return made[0]
  },
}

export const TASK_TOOLS: readonly OwnTool[] = [list, comment]
export const TASK_MAKE_TOOLS: readonly OwnTool[] = [create as OwnTool]
