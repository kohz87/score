import type { ChatRunning, ChatWork, WorkAgent, WorkAsk, WorkRound } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { failuresOf } from './failures.ts'
import { countsOf, readList } from './lists.ts'
import { pausesOf } from './pauses.ts'
import { shortList, shownStep, stateOf } from './shown.ts'
import { headsOf, standingsOf, type Head, type Standing } from './standing.ts'
import { liveTurns, newestStep, openAsks } from './turns.ts'

// The work of one chat (decision 260): how the newest turn of each agent stands, its newest list in the piece of work that is at hand,
// and what runs beside. A finished list stays until another one comes.

const ROUNDS = 20

type Listed = Pick<WorkAgent, 'done' | 'total' | 'steps' | 'stepsLeft' | 'changedAt' | 'listIsOver'>
const NO_LIST: Listed = {
  done: 0,
  total: 0,
  steps: [],
  stepsLeft: 0,
  changedAt: null,
  listIsOver: false,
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
const withList = (one: Standing, now: string | null, list: Partial<Listed>): WorkAgent => {
  const { agentId, runId, roomId, messageId, state, forAgent, waitsFor, ask } = one
  const { startedAt, endedAt } = one
  return {
    ...{ agentId, runId, roomId, messageId, state, forAgent, waitsFor, now, ask },
    ...{ startedAt, endedAt, ...NO_LIST, ...list },
  }
}

const sum = (agents: readonly Pick<WorkAgent, 'done' | 'total'>[]) => ({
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
  const failures = failuresOf(sqlite, jobId)
  const { atWork, newest, heads, agents: standing } = standingsOf(sqlite, [jobId], { turns, asks, failures }).get(jobId)! // prettier-ignore
  const agents = standing
    .map((one) => {
      const head = heads.get(one.agentId)
      const isLive = one.runId !== null && turns.some(({ runId }) => runId === one.runId)
      const now = isLive
        ? (long.find(({ runId }) => runId === one.runId)?.now ??
          (one.messageId && newestStep(sqlite, one.messageId)))
        : null
      return withList(one, now, head ? listed(head, one, all).list : {})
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
    rounds.map((round) => [jobId, `goal:${goalId}:${round}`] as const),
  )
  return rounds.flatMap((round) => {
    const agents = lists
      .filter((head) => head.round === round)
      .map((head) => {
        const { state, list } = listed(head, null, true)
        const { agentId, runId, roomId, messageId, startedAt, endedAt } = head
        const its = { agentId, runId, roomId, messageId, startedAt, endedAt, state, work: null }
        return withList({ ...its, ask: null, forAgent: null, waitsFor: null }, null, list)
      })
      .sort(byStart)
    return agents.length > 0 ? [{ round, ...sum(agents), agents }] : []
  })
}
