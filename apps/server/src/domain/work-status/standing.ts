import type { WorkAgent, WorkAsk } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { Failure } from './failures.ts'
import { countsOf, readList, stands } from './lists.ts'
import { stateOf } from './shown.ts'
import { lastTurns, type LastTurn, type LiveTurn } from './turns.ts'

// How each agent of a chat stands, and which list is its newest (decision 260): the same answer for the chat itself and for Home, which
// asks for many chats at once.

const HeadSchema = z.object({
  ...{ jobId: z.string(), agentId: z.string(), work: z.string(), list: z.string() },
  ...{ round: z.int().nullable(), runId: z.string(), roomId: z.string(), messageId: z.string() },
  ...{
    startedAt: z.string(),
    endedAt: z.string().nullable(),
    status: z.string(),
    stopped: z.int(),
  },
})
export type Head = z.infer<typeof HeadSchema>

const NewestSchema = z.object({
  ...{ jobId: z.string(), work: z.string(), goalId: z.string().nullable() },
  round: z.int().nullable(),
})
const newestWorks = (sqlite: DatabaseSync, jobIds: readonly string[]) =>
  z.array(NewestSchema).parse(
    sqlite
      .prepare(
        `SELECT l.job_id AS jobId, l.work, l.goal_id AS goalId, l.round
         FROM json_each(?) want CROSS JOIN work_lists l ON l.run_id = (
           SELECT l.run_id FROM work_lists l CROSS JOIN message_runs m ON m.run_id = l.run_id AND ${stands('m')}
           WHERE l.job_id = want.value ORDER BY l.started_at DESC, l.rowid DESC LIMIT 1)`,
      )
      .all(JSON.stringify(jobIds)),
  )

/** The newest list of each agent in each of these pieces of work, the newest first. */
export const headsOf = (
  sqlite: DatabaseSync,
  works: readonly (readonly [jobId: string, work: string])[],
): Head[] =>
  z.array(HeadSchema).parse(
    sqlite
      .prepare(
        `WITH newest AS (
           SELECT l.run_id, m.room_id, m.message_id, m.stop_requested_at IS NOT NULL AS stopped,
             row_number() OVER (PARTITION BY l.job_id, l.agent_id, l.work ORDER BY l.started_at DESC, l.rowid DESC) AS n
           FROM json_each(?) want CROSS JOIN work_lists l ON l.job_id = want.value ->> 0 AND l.work = want.value ->> 1
           CROSS JOIN message_runs m ON m.run_id = l.run_id AND ${stands('m')})
         SELECT l.job_id AS jobId, l.run_id AS runId, l.agent_id AS agentId, l.work, l.list, l.round, r.started_at AS startedAt,
           r.ended_at AS endedAt, r.status, n.stopped, n.room_id AS roomId, n.message_id AS messageId
         FROM newest n CROSS JOIN work_lists l ON l.run_id = n.run_id CROSS JOIN runs r ON r.id = l.run_id
         WHERE n.n = 1 ORDER BY l.started_at DESC, l.rowid DESC`,
      )
      .all(JSON.stringify(works)),
  )

/** The round that the goal of this chat is in goes on, also between two turns and while it waits for the person. */
const goalAtWork = (sqlite: DatabaseSync) => {
  const goal = sqlite.prepare(
    `SELECT id, round FROM goals WHERE job_id = ?
       AND (state = 'running' OR (state = 'paused' AND pause_reason != 'you'))`,
  )
  return (jobId: string) => {
    const row = goal.get(jobId)
    if (!row || Number(row['round']) === 0) return null
    const [goalId, round] = [String(row['id']), Number(row['round'])]
    return { goalId, round, work: `goal:${goalId}:${round}` }
  }
}

const PartSchema = z.object({
  ...{ agentId: z.string(), forAgent: z.string().nullable(), waitsFor: z.string().nullable() },
  roomId: z.string(),
})
/** What the agents of this round still have to do, turn or no turn. */
const openParts = (sqlite: DatabaseSync, jobId: string, goalId: string, round: number) =>
  z.array(PartSchema).parse(
    sqlite
      .prepare(
        `SELECT p.agent_id AS agentId, p.from_agent AS forAgent, p.waits_for AS waitsFor,
           coalesce((SELECT room_id FROM goal_rooms WHERE chat_job_id = ?1), (SELECT room_id FROM jobs WHERE id = ?1)) AS roomId
         FROM goal_parts p WHERE p.goal_id = ?2 AND p.round = ?3 AND p.own = 0 AND p.state IN ('waits', 'working') ORDER BY p.n DESC`,
      )
      .all(jobId, goalId, round),
  )

export function liveState(
  { runId, status }: Pick<LiveTurn, 'runId' | 'status'>,
  ask: WorkAsk | null,
): 'works' | 'asks' | 'waits' {
  if (ask || status === 'waiting_for_approval') return 'asks'
  return runId === null || status === 'queued' ? 'waits' : 'works'
}
const PRESSING = { asks: 0, works: 1, waits: 2 }

/** An agent without its list. */
export type Standing = Pick<
  WorkAgent,
  | 'agentId'
  | 'runId'
  | 'roomId'
  | 'messageId'
  | 'state'
  | 'forAgent'
  | 'waitsFor'
  | 'startedAt'
  | 'endedAt'
  | 'ask'
> & {
  /** What its turn or its part belongs to; null: nothing goes on. */
  work: string | null
}
function ended(turn: LastTurn, open: boolean, goesOn: boolean): Standing {
  const { agentId, runId, roomId, messageId, startedAt, endedAt, forAgent, work } = turn
  const state = stateOf({ status: turn.status, stopped: turn.stopped === 1, goesOn, open })
  return {
    ...{ agentId, runId, roomId, messageId, startedAt, endedAt, forAgent, work, state },
    ...{ waitsFor: null, ask: null },
  }
}

/** What was read of all these chats at once: their turns at work, what is asked, and what failed. */
export interface Known {
  turns: readonly LiveTurn[]
  asks: ReadonlyMap<string, WorkAsk>
  failures: readonly Failure[]
}
export interface ChatStanding {
  /** The round that its goal is in; null: none is at work. */
  atWork: { goalId: string; round: number; work: string } | null
  /** What the newest list is of. */
  newest: z.infer<typeof NewestSchema> | undefined
  agents: Standing[]
  heads: Map<string, Head>
}

export function standingsOf(
  sqlite: DatabaseSync,
  jobIds: readonly string[],
  known: Known,
): Map<string, ChatStanding> {
  const goalOf = goalAtWork(sqlite)
  const newestOf = new Map(newestWorks(sqlite, jobIds).map((one) => [one.jobId, one]))
  const turnsOf = Map.groupBy(known.turns, ({ jobId }) => jobId)
  const failuresOf = Map.groupBy(known.failures, ({ jobId }) => jobId)
  const chats = jobIds.map((jobId) => {
    const [turns, failures] = [turnsOf.get(jobId) ?? [], failuresOf.get(jobId) ?? []]
    const atWork = goalOf(jobId)
    const last = newestOf.get(jobId)
    // What an earlier round left isn't this one's.
    const newest = atWork && last?.goalId === atWork.goalId && last.round !== atWork.round ? undefined : last // prettier-ignore
    const goesOn = new Set([...turns.map(({ work }) => work), ...(atWork ? [atWork.work] : [])])
    const works = new Set([
      ...(newest ? [newest.work] : []),
      ...goesOn,
      ...failures.flatMap(({ work }) => work ?? []),
    ])
    const failed = new Set(failures.map(({ agentId }) => agentId))
    const parts = atWork ? openParts(sqlite, jobId, atWork.goalId, atWork.round) : []
    return { jobId, turns, atWork, newest, goesOn, works, failed, parts }
  })
  const listsOf = Map.groupBy(
    headsOf(sqlite, chats.flatMap(({ jobId, works }) => [...works].map((work) => [jobId, work] as const))), // prettier-ignore
    ({ jobId }) => jobId,
  )
  const open = chats.map((chat) => {
    const heads = new Map<string, Head>()
    const lists = listsOf.get(chat.jobId) ?? []
    // First the list of what goes on, whatever else the agent left behind.
    for (const head of [...lists.filter(({ work }) => chat.goesOn.has(work)), ...lists])
      if (!heads.has(head.agentId)) heads.set(head.agentId, head)
    const now = liveOnes(chat.turns, known.asks)
    const others = [...heads.keys(), ...chat.failed, ...chat.parts.map(({ agentId }) => agentId)].filter((id) => !now.has(id)) // prettier-ignore
    return { ...chat, heads, now, others: new Set(others) }
  })
  const ends = lastTurns(sqlite, open.flatMap(({ jobId, others }) => [...others].map((agentId) => [jobId, agentId] as const))) // prettier-ignore
  const endsOf = Map.groupBy(ends, ({ jobId }) => jobId)
  return new Map(
    open.map(({ jobId, atWork, newest, heads, now, goesOn, failed, parts }) => {
      const last = new Map((endsOf.get(jobId) ?? []).map((turn) => [turn.agentId, turn]))
      for (const { agentId, roomId, forAgent, waitsFor } of parts) {
        // What failed before the goal is still news.
        if (now.has(agentId) || failed.has(agentId)) continue
        const turn = last.get(agentId)
        const before = turn?.work === atWork!.work ? turn : undefined
        now.set(agentId, {
          ...{ agentId, roomId, forAgent, waitsFor, state: 'waits', work: atWork!.work, ask: null },
          ...{ runId: before?.runId ?? null, messageId: before?.messageId ?? null },
          ...{ startedAt: before?.startedAt ?? null, endedAt: before?.endedAt ?? null },
        })
      }
      for (const [agentId, turn] of last) {
        if (now.has(agentId)) continue
        const head = heads.get(agentId)
        const counts = head && countsOf(readList(head.list))
        const isOpen =
          counts !== undefined && head!.work === turn.work && counts.done < counts.total
        now.set(agentId, ended(turn, isOpen, goesOn.has(turn.work)))
      }
      return [jobId, { atWork, newest, heads, agents: [...now.values()] }]
    }),
  )
}

/** Of several turns of an agent the most pressing one. */
function liveOnes(turns: readonly LiveTurn[], asks: Known['asks']): Map<string, Standing> {
  const live = turns.map((turn): Standing & { state: keyof typeof PRESSING } => {
    const { agentId, runId, roomId, messageId, startedAt, forAgent, work } = turn
    const ask = runId === null ? null : (asks.get(runId) ?? null)
    return {
      ...{ agentId, runId, roomId, messageId, startedAt, endedAt: null, forAgent, waitsFor: null },
      ...{ state: liveState(turn, ask), ask, work },
    }
  })
  const now = new Map<string, Standing>()
  for (const one of live.sort((a, b) => PRESSING[a.state] - PRESSING[b.state]))
    if (!now.has(one.agentId)) now.set(one.agentId, one)
  return now
}
