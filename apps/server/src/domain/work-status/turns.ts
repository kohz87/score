import type { WorkAsk } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { plainLine } from '../../plain-line.ts'
import { inChat, jobsOf, stands, workOf } from './lists.ts'

// What is at work now, and what waits for the person: for a chat and for Home (decision 260).

const TurnSchema = z.object({
  ...{ agentId: z.string(), runId: z.string().nullable(), chain: z.string() },
  ...{ roomId: z.string(), messageId: z.string(), jobId: z.string() },
  ...{ goalId: z.string().nullable(), round: z.int().nullable() },
  ...{ status: z.string().nullable(), startedAt: z.string().nullable(), createdAt: z.string() },
  forAgent: z.string().nullable(),
})
export type LiveTurn = z.infer<typeof TurnSchema> & { work: string }

/** SQL: a run that isn't over. */
export const LIVE = "('queued', 'running', 'waiting_for_approval')"

/** SQL: the agent that gave `m` its work, as a part `p` of a goal or in an exchange. NULL: the person did. */
const GIVEN_BY = `coalesce(p.from_agent,
  (SELECT x.from_agent_id FROM exchanges x WHERE x.id = m.exchange_id AND x.to_agent_id = m.agent_id))`

/** The turns that wait or work, the oldest first; `jobId` is the chat that the person sees. Without one: of every chat. */
export function liveTurns(sqlite: DatabaseSync, jobId?: string): LiveTurn[] {
  const here = `m.job_id IN ${jobsOf('?1')} AND`
  const sql = `SELECT m.agent_id AS agentId, m.run_id AS runId, m.chain_id AS chain, m.room_id AS roomId, m.message_id AS messageId,
      coalesce(g.chat_job_id, m.job_id) AS jobId, p.goal_id AS goalId, p.round, r.status, r.started_at AS startedAt, m.created_at AS createdAt,
      ${GIVEN_BY} AS forAgent
    FROM message_runs m LEFT JOIN runs r ON r.id = m.run_id LEFT JOIN goal_rooms g ON g.job_id = m.job_id
    LEFT JOIN goal_steps s ON s.turn_id = m.turn_id LEFT JOIN goal_parts p ON p.id = s.part_id
    WHERE ${jobId === undefined ? '' : here} m.state IN ('pending', 'active') AND ${inChat('m')}
      AND (m.run_id IS NULL OR r.status IN ${LIVE})
    ORDER BY m.created_at, m.message_id`
  const rows = sqlite.prepare(sql).all(...(jobId === undefined ? [] : [jobId]))
  return z
    .array(TurnSchema)
    .parse(rows)
    .map((turn) => ({ ...turn, work: workOf(turn) }))
}

const LastSchema = z.object({
  jobId: z.string(),
  ...{ agentId: z.string(), runId: z.string(), chain: z.string(), roomId: z.string() },
  ...{ messageId: z.string(), goalId: z.string().nullable(), round: z.int().nullable() },
  ...{ status: z.string(), startedAt: z.string(), endedAt: z.string().nullable() },
  ...{ stopped: z.int(), forAgent: z.string().nullable() },
})
export type LastTurn = z.infer<typeof LastSchema> & { work: string }
/** The newest turn that began, of each of these agents in its chat. */
export function lastTurns(
  sqlite: DatabaseSync,
  agents: readonly (readonly [jobId: string, agentId: string])[],
): LastTurn[] {
  if (agents.length === 0) return []
  const rows = sqlite
    .prepare(
      `SELECT * FROM (
         SELECT want.value ->> 0 AS jobId, m.agent_id AS agentId, m.run_id AS runId, m.chain_id AS chain, m.room_id AS roomId,
           m.message_id AS messageId, p.goal_id AS goalId, p.round, r.status, r.started_at AS startedAt, r.ended_at AS endedAt,
           m.stop_requested_at IS NOT NULL OR r.error IS 'history_reset' AS stopped, ${GIVEN_BY} AS forAgent,
           row_number() OVER (PARTITION BY want.key ORDER BY r.started_at DESC, r.rowid DESC) AS n
         FROM json_each(?) want CROSS JOIN message_runs m ON m.agent_id = want.value ->> 1 AND m.job_id IN ${jobsOf('want.value ->> 0')}
         CROSS JOIN runs r ON r.id = m.run_id
         LEFT JOIN goal_steps s ON s.turn_id = m.turn_id LEFT JOIN goal_parts p ON p.id = s.part_id
         WHERE ${inChat('m')} AND ${stands('m')}) WHERE n = 1`,
    )
    .all(JSON.stringify(agents))
  return z
    .array(LastSchema)
    .parse(rows)
    .map((turn) => ({ ...turn, work: workOf(turn) }))
}

/** Steps that only keep the agent's list, or look a tool up: the one before them says more. */
const NO_STEP =
  "('TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet', 'ToolSearch', 'todo', 'todo_list')"
const StepSchema = z.object({
  ...{ tool: z.string(), preview: z.string().nullable(), says: z.string().nullable() },
  ...{ status: z.string(), startedAt: z.string(), endedAt: z.string().nullable() },
})
const BEGIN_TOGETHER_MS = 2 * 60_000
/** What an agent does now. `nowSaid`: its command is told in the words of the model. `nowSince`: null when nobody knows. */
export type Now = { now: string; nowSaid?: true; nowSince: string | null }

/**
 * The step of a turn that runs, else its newest, as "Tool: what" in one line; not one of its own sub-agents. From the rows of the steps:
 * the message has them only once its reply is over, and no more than thirty. Null: it made none.
 */
export function newestStep(sqlite: DatabaseSync, runId: string): Now | null {
  const find = (which: string) =>
    sqlite
      .prepare(
        `SELECT tool, preview, says, status, started_at AS startedAt, ended_at AS endedAt FROM tool_calls
         WHERE run_id = ? AND parent_call_id IS NULL ${which} AND tool NOT IN ${NO_STEP} ORDER BY seq DESC LIMIT 1`,
      )
      .get(runId)
  const newest = StepSchema.safeParse(find('')).data
  if (!newest) return null
  // Of several at once a later one may be over already. They begin together: one that others followed much later has ended untold.
  const runs = StepSchema.safeParse(find("AND status = 'running'")).data
  const isBeside =
    runs && Date.parse(newest.startedAt) - Date.parse(runs.startedAt) <= BEGIN_TOGETHER_MS
  const step = isBeside ? runs : newest
  // It was refused or went wrong, and what the agent makes of that isn't known yet.
  if (step.status === 'error') return { now: THINKING, nowSince: step.endedAt }
  const { tool, preview, says, status, startedAt } = step
  // "Linear: list_issues: {…}" is a tool of a connector. What another tool was given never looks like one.
  const given = tool.includes(': ') ? preview : preview?.replace(/^([\w.-]+): (?=[{[])/, '$1 : ')
  const about = says ?? given
  return {
    now: plainLine(about ? `${tool}: ${about}` : tool, WORDS_BYTES),
    ...(says === null ? {} : { nowSaid: true as const }),
    // Of one that is over the time would go on counting while the agent thinks or writes.
    nowSince: status === 'running' ? startedAt : null,
  }
}

const THINKING = 'Thinking'
/** What a turn at work does now, also between two steps. */
export function doesNow(sqlite: DatabaseSync, runId: string): Now {
  // The turn itself rests: its last step is long over.
  const rests = sqlite.prepare('SELECT 1 FROM coding_work WHERE run_id = ? AND beside = 1')
  if (rests.get(runId)) return { now: 'Waits for what runs in the background', nowSince: null }
  const step = newestStep(sqlite, runId)
  if (step) return step
  const run = sqlite.prepare('SELECT started_at AS at FROM runs WHERE id = ?').get(runId)
  return { now: THINKING, nowSince: z.string().nullable().catch(null).parse(run?.['at']) }
}

const WORDS_BYTES = 480
const AskSchema = z.object({
  ...{ kind: z.enum(['approval', 'question']), id: z.string(), runId: z.string() },
  ...{ text: z.string(), at: z.string() },
})
/** What is asked of the person, by run; of several the oldest. */
export function openAsks(sqlite: DatabaseSync): Map<string, WorkAsk> {
  const rows = sqlite
    .prepare(
      `SELECT 'approval' AS kind, id, run_id AS runId, description AS text, created_at AS at FROM approvals
         WHERE phase = 'human_pending' AND visible = 1 AND run_id IS NOT NULL
       UNION ALL SELECT 'question', id, run_id, question, created_at FROM agent_questions WHERE status = 'pending'
       ORDER BY at DESC, id DESC`,
    )
    .all()
  return new Map(
    z
      .array(AskSchema)
      .parse(rows)
      .map((ask) => [ask.runId, { ...ask, text: plainLine(ask.text, WORDS_BYTES) }]),
  )
}
