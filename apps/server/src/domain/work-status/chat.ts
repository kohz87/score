import type { ChatRunning, ChatWork, WorkAgent, WorkAsk, WorkRound } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { failuresOf } from './failures.ts'
import { countsOf, readList, stands } from './lists.ts'
import { pausesOf } from './pauses.ts'
import { shortList, shownStep, stateOf } from './shown.ts'
import {
  lastTurns,
  liveTurns,
  newestStep,
  openAsks,
  type LastTurn,
  type LiveTurn,
} from './turns.ts'

// The work of one chat (decision 260): how the newest turn of each agent stands, its newest list in the piece of work that is at hand,
// and what runs beside. A finished list stays until another one comes.

const ROUNDS = 20

const HeadSchema = z.object({
  ...{ agentId: z.string(), work: z.string(), list: z.string(), round: z.int().nullable() },
  ...{ runId: z.string(), roomId: z.string(), messageId: z.string(), startedAt: z.string() },
  ...{ endedAt: z.string().nullable(), status: z.string(), stopped: z.int() },
})
type Head = z.infer<typeof HeadSchema>

/** SQL: a list whose answer is still in the chat. */
const STANDS = `JOIN message_runs m ON m.run_id = l.run_id AND ${stands('m')}`

const NewestSchema = z.object({
  ...{ work: z.string(), goalId: z.string().nullable(), round: z.int().nullable() },
})
const newestWork = (sqlite: DatabaseSync, jobId: string) =>
  NewestSchema.optional().parse(
    sqlite
      .prepare(
        `SELECT l.work, l.goal_id AS goalId, l.round FROM work_lists l ${STANDS}
         WHERE l.job_id = ? ORDER BY l.started_at DESC, l.rowid DESC LIMIT 1`,
      )
      .get(jobId),
  )

/** The newest list of each agent in these pieces of work. */
const headsOf = (sqlite: DatabaseSync, jobId: string, works: readonly string[]): Head[] =>
  z.array(HeadSchema).parse(
    sqlite
      .prepare(
        `WITH newest AS (
           SELECT l.run_id, l.work, m.room_id, m.message_id, m.stop_requested_at IS NOT NULL AS stopped,
             row_number() OVER (PARTITION BY l.agent_id, l.work ORDER BY l.started_at DESC, l.rowid DESC) AS n
           FROM work_lists l ${STANDS} WHERE l.job_id = ? AND l.work IN (SELECT value FROM json_each(?)))
         SELECT l.run_id AS runId, l.agent_id AS agentId, l.work, l.list, l.round, r.started_at AS startedAt,
           r.ended_at AS endedAt, r.status, n.stopped, n.room_id AS roomId, n.message_id AS messageId
         FROM newest n JOIN work_lists l ON l.run_id = n.run_id JOIN runs r ON r.id = l.run_id
         WHERE n.n = 1 ORDER BY l.started_at DESC, l.rowid DESC`,
      )
      .all(jobId, JSON.stringify(works)),
  )

/** The round that the goal of this chat is in goes on, also between two turns and while it waits for the person. */
export function goalAtWork(sqlite: DatabaseSync, jobId: string) {
  const row = sqlite
    .prepare(
      `SELECT id, round FROM goals WHERE job_id = ?
         AND (state = 'running' OR (state = 'paused' AND pause_reason != 'you'))`,
    )
    .get(jobId)
  if (!row || Number(row['round']) === 0) return null
  const [goalId, round] = [String(row['id']), Number(row['round'])]
  return { goalId, round, work: `goal:${goalId}:${round}` }
}

const PartSchema = z.object({
  ...{ agentId: z.string(), forAgent: z.string().nullable(), waitsFor: z.string().nullable() },
  ...{ roomId: z.string(), givenAt: z.string() },
})
/** What the agents of this round still have to do, turn or no turn. */
const openParts = (sqlite: DatabaseSync, jobId: string, goalId: string, round: number) =>
  z.array(PartSchema).parse(
    sqlite
      .prepare(
        `SELECT p.agent_id AS agentId, p.from_agent AS forAgent, p.waits_for AS waitsFor, p.given_at AS givenAt,
           coalesce((SELECT room_id FROM goal_rooms WHERE chat_job_id = ?1), (SELECT room_id FROM jobs WHERE id = ?1)) AS roomId
         FROM goal_parts p WHERE p.goal_id = ?2 AND p.round = ?3 AND p.own = 0 AND p.state IN ('waits', 'working') ORDER BY p.n DESC`,
      )
      .all(jobId, goalId, round),
  )

type Listed = Pick<WorkAgent, 'done' | 'total' | 'steps' | 'stepsLeft' | 'changedAt' | 'listIsOver'>
const NO_LIST: Listed = {
  done: 0,
  total: 0,
  steps: [],
  stepsLeft: 0,
  changedAt: null,
  listIsOver: false,
}

export function liveState(
  { runId, status }: Pick<LiveTurn, 'runId' | 'status'>,
  ask: WorkAsk | null,
): 'works' | 'asks' | 'waits' {
  if (ask || status === 'waiting_for_approval') return 'asks'
  return runId === null || status === 'queued' ? 'waits' : 'works'
}
const PRESSING = { asks: 0, works: 1, waits: 2 }

type Standing = Omit<WorkAgent, keyof Listed> & {
  /** What its turn or its part belongs to; null: nothing goes on. */
  work: string | null
}
function ended(turn: LastTurn, open: boolean, goesOn: boolean): Standing {
  const { agentId, runId, roomId, messageId, startedAt, endedAt, forAgent, work } = turn
  const state = stateOf({ status: turn.status, stopped: turn.stopped === 1, goesOn, open })
  return {
    ...{ agentId, runId, roomId, messageId, startedAt, endedAt, forAgent, work, state },
    ...{ waitsFor: null, now: null, ask: null },
  }
}

/** An earlier list is as its own turn left it, whatever the agent does now. */
function listed(head: Head, now: Standing | null, all: boolean) {
  const list = readList(head.list)
  const counts = countsOf(list)
  const listIsOver = now !== null && now.work !== head.work
  const state =
    now === null || listIsOver
      ? stateOf({ status: head.status, stopped: head.stopped === 1, goesOn: false, open: counts.done < counts.total }) // prettier-ignore
      : now.state
  const steps = list.steps.map((step) => shownStep(step, state))
  const shown = all ? steps : shortList(steps)
  const { changedAt } = list
  return { state, list: { ...counts, steps: shown, stepsLeft: counts.total - shown.length, changedAt, listIsOver } } // prettier-ignore
}
const withList = (one: Standing, list: Partial<Listed>): WorkAgent => {
  const { agentId, runId, roomId, messageId, state, forAgent, waitsFor, now, ask } = one
  const { startedAt, endedAt } = one
  return {
    ...{ agentId, runId, roomId, messageId, state, forAgent, waitsFor, now, ask },
    ...{ startedAt, endedAt, ...NO_LIST, ...list },
  }
}

export const sum = (agents: readonly Pick<WorkAgent, 'done' | 'total'>[]) => ({
  done: agents.reduce((n, agent) => n + agent.done, 0),
  total: agents.reduce((n, agent) => n + agent.total, 0),
})
const byStart = (a: WorkAgent, b: WorkAgent) =>
  // One whose turn hasn't begun comes last.
  Number(a.startedAt === null) - Number(b.startedAt === null) ||
  (a.startedAt ?? '').localeCompare(b.startedAt ?? '') ||
  a.agentId.localeCompare(b.agentId)

/** `running`: what "Running now" says of the chat at the same moment. `all`: whole lists, and the earlier rounds of the goal. */
export function chatWork(
  sqlite: DatabaseSync,
  jobId: string,
  { at, turns: long, items, itemsLeft, over }: ChatRunning,
  all = false,
): ChatWork {
  const turns = liveTurns(sqlite, jobId)
  const asks = turns.length > 0 ? openAsks(sqlite) : new Map<string, WorkAsk>()
  const atWork = goalAtWork(sqlite, jobId)
  const last = newestWork(sqlite, jobId)
  // What an earlier round left isn't this one's.
  const newest = atWork && last?.goalId === atWork.goalId && last.round !== atWork.round ? undefined : last // prettier-ignore
  const goesOn = new Set([...turns.map(({ work }) => work), ...(atWork ? [atWork.work] : [])])
  const failures = failuresOf(sqlite, jobId)
  const failed = new Set(failures.map(({ agentId }) => agentId))
  const heads = new Map<string, Head>()
  // First the list of what goes on, whatever else the agent left behind.
  const lists = headsOf(sqlite, jobId, [
    ...new Set([
      ...(newest ? [newest.work] : []),
      ...goesOn,
      ...failures.flatMap(({ work }) => work ?? []),
    ]),
  ])
  for (const head of [...lists.filter(({ work }) => goesOn.has(work)), ...lists])
    if (!heads.has(head.agentId)) heads.set(head.agentId, head)

  const now = new Map<string, Standing>()
  const live = turns.map((turn): Standing & { state: keyof typeof PRESSING } => {
    const { agentId, runId, roomId, messageId, startedAt, forAgent, work } = turn
    const ask = runId === null ? null : (asks.get(runId) ?? null)
    return {
      ...{ agentId, runId, roomId, messageId, startedAt, endedAt: null, forAgent, waitsFor: null },
      ...{ state: liveState(turn, ask), ask, work },
      now:
        long.find((one) => one.runId === runId)?.now ??
        (messageId && newestStep(sqlite, messageId)),
    }
  })
  for (const one of live.sort((a, b) => PRESSING[a.state] - PRESSING[b.state]))
    if (!now.has(one.agentId)) now.set(one.agentId, one)
  const parts = atWork ? openParts(sqlite, jobId, atWork.goalId, atWork.round) : []
  const others = [...heads.keys(), ...failed, ...parts.map(({ agentId }) => agentId)].filter((id) => !now.has(id)) // prettier-ignore
  const ends = lastTurns(sqlite, jobId, others)
  for (const { agentId, roomId, forAgent, waitsFor } of parts) {
    // What failed before the goal is still news.
    if (now.has(agentId) || failed.has(agentId)) continue
    const turn = ends.get(agentId)
    const before = turn?.work === atWork!.work ? turn : undefined
    now.set(agentId, {
      ...{ agentId, roomId, forAgent, waitsFor, state: 'waits', work: atWork!.work },
      ...{ runId: before?.runId ?? null, messageId: before?.messageId ?? null },
      ...{ startedAt: before?.startedAt ?? null, endedAt: before?.endedAt ?? null },
      ...{ now: null, ask: null },
    })
  }
  for (const [agentId, turn] of ends) {
    if (now.has(agentId)) continue
    const head = heads.get(agentId)
    const counts = head && countsOf(readList(head.list))
    const open = counts !== undefined && head!.work === turn.work && counts.done < counts.total
    now.set(agentId, ended(turn, open, goesOn.has(turn.work)))
  }

  const agents = [...now.values()]
    .map((one) => {
      const head = heads.get(one.agentId)
      return withList(one, head ? listed(head, one, all).list : {})
    })
    .sort(byStart)
  const pauses = pausesOf(sqlite, jobId).map(({ pause }) => pause)
  const goal = atWork ?? (newest?.goalId && newest.round ? { goalId: newest.goalId, round: newest.round } : null) // prettier-ignore
  const counts = sum(agents)
  return {
    ...{ at, show: counts.total > 0 || items.length > 0, ...counts, agents, pauses },
    goal: goal && { goalId: goal.goalId, round: goal.round },
    running: { items, itemsLeft, over },
    earlier: all && goal ? earlier(sqlite, jobId, goal.goalId, goal.round) : [],
  }
}

function earlier(sqlite: DatabaseSync, jobId: string, goalId: string, now: number): WorkRound[] {
  const rounds = Array.from({ length: Math.min(ROUNDS, now - 1) }, (_, n) => now - 1 - n)
  const lists = headsOf(
    sqlite,
    jobId,
    rounds.map((round) => `goal:${goalId}:${round}`),
  )
  return rounds.flatMap((round) => {
    const agents = lists
      .filter((head) => head.round === round)
      .map((head) => {
        const { state, list } = listed(head, null, true)
        const { agentId, runId, roomId, messageId, startedAt, endedAt } = head
        const its = { agentId, runId, roomId, messageId, startedAt, endedAt, state, work: null }
        return withList({ ...its, ask: null, forAgent: null, waitsFor: null, now: null }, list)
      })
      .sort(byStart)
    return agents.length > 0 ? [{ round, ...sum(agents), agents }] : []
  })
}
