import { HOME_WORK_MOST, type HomeWork, type HomeWorkLine } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { chatName } from '../plain-names.ts'
import { isChatShown } from '../shown-chats.ts'
import { chatWork, goalAtWork, liveState, sum } from './chat.ts'
import { failuresOf } from './failures.ts'
import { readList } from './lists.ts'
import { pausesOf } from './pauses.ts'
import type { KeptList, Step } from './step-list.ts'
import { liveTurns, openAsks, type LiveTurn } from './turns.ts'

// The work of all chats, for Home (decision 260). It begins with what is at work, waits or failed, each found by an index, so chats at
// rest cost nothing however many there are.

const NEXT = 4

/** One thing that a chat's line can be about; the most pressing one is what it says. */
type Part = Pick<HomeWorkLine, 'kind' | 'agentId' | 'ask' | 'reason' | 'at' | 'restarted'> & {
  list: KeptList | null
}

const RANK = { asks: 0, failed: 1, works: 2 } as const
const doingOf = (list: KeptList | null): Step | undefined =>
  list?.steps.find(({ state }) => state === 'doing')
const byRank = (a: Pick<Part, 'kind' | 'at'>, b: Pick<Part, 'kind' | 'at'>) =>
  RANK[a.kind] - RANK[b.kind] || b.at.localeCompare(a.at)

export function homeWork(sqlite: DatabaseSync, at: string): HomeWork {
  const chats = new Map<string, Part[]>()
  const put = (jobId: string, part: Part) => chats.set(jobId, [...(chats.get(jobId) ?? []), part])
  const newest = sqlite.prepare(
    'SELECT list FROM work_lists WHERE job_id = ? AND work = ? AND agent_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 1',
  )
  const listOf = ({ jobId, work, agentId }: Pick<LiveTurn, 'jobId' | 'work' | 'agentId'>) => {
    const row = newest.get(jobId, work, agentId)
    return row ? readList(row['list']) : null
  }

  const asks = openAsks(sqlite)
  for (const turn of liveTurns(sqlite)) {
    const ask = turn.runId === null ? null : (asks.get(turn.runId) ?? null)
    const list = listOf(turn)
    const kind = liveState(turn, ask) === 'asks' ? 'asks' : 'works'
    const since = kind === 'asks' ? ask?.at : doingOf(list)?.startedAt
    put(turn.jobId, {
      ...{
        kind,
        agentId: turn.agentId,
        ask: ask?.text ?? null,
        reason: null,
        restarted: false,
        list,
      },
      at: since ?? turn.startedAt ?? turn.createdAt,
    })
  }
  for (const { jobId, pause } of pausesOf(sqlite)) {
    const { agentId, text: ask, reason, at: since } = pause
    put(jobId, { kind: 'asks', agentId, ask, reason, restarted: false, at: since, list: null })
  }
  const own = sqlite.prepare('SELECT list FROM work_lists WHERE run_id = ?')
  for (const { jobId, agentId, runId, at: since, status } of failuresOf(sqlite)) {
    const row = own.get(runId)
    const list = row ? readList(row['list']) : null
    const restarted = status === 'interrupted'
    put(jobId, { kind: 'failed', agentId, ask: null, reason: null, restarted, at: since, list })
  }
  // Between two turns of a goal Score itself looks, or it waits for a limit.
  for (const row of sqlite
    .prepare("SELECT job_id, updated_at FROM goals WHERE state = 'running'")
    .all()) {
    const jobId = String(row['job_id'])
    if (chats.has(jobId)) continue
    const left = sqlite
      .prepare(
        'SELECT list FROM work_lists WHERE job_id = ? AND work = ? ORDER BY started_at DESC, rowid DESC LIMIT 1',
      )
      .get(jobId, goalAtWork(sqlite, jobId)?.work ?? '')
    const list = left ? readList(left['list']) : null
    const waits = list && { ...list, steps: list.steps.map((step) => step.state === 'doing' ? { ...step, state: 'to_do' as const } : step) } // prettier-ignore
    put(jobId, { kind: 'works', agentId: null, ask: null, reason: null, restarted: false, at: String(row['updated_at']), list: waits }) // prettier-ignore
  }

  const place = sqlite.prepare(
    `SELECT j.room_id, j.title, j.is_default FROM jobs j JOIN rooms r ON r.id = j.room_id
     WHERE j.id = ? AND j.deleted_at IS NULL AND r.archived = 0`,
  )
  const lines = [...chats].flatMap(([jobId, parts]) => {
    const row = place.get(jobId)
    const roomId = String(row?.['room_id'])
    if (!row || !isChatShown(sqlite, roomId)) return []
    const names = { roomId, jobId, name: chatName(sqlite, roomId) }
    return [
      { ...names, title: row['is_default'] === 1 ? null : String(row['title']), ...lineOf(parts) },
    ]
  })
  lines.sort(byRank)
  const count = (kind: HomeWorkLine['kind']) => lines.filter((line) => line.kind === kind).length
  return {
    ...{ at, counts: { asks: count('asks'), failed: count('failed'), works: count('works') } },
    ...{
      lines: lines
        .slice(0, HOME_WORK_MOST)
        .map((line) => ({ ...line, ...countsIn(sqlite, line.jobId, at) })),
      linesLeft: Math.max(0, lines.length - HOME_WORK_MOST),
    },
  }
}

/** As the chat itself counts, without what an earlier request left there. */
function countsIn(sqlite: DatabaseSync, jobId: string, at: string) {
  const bare = { at, turns: [], items: [], itemsLeft: 0, over: [] }
  return sum(chatWork(sqlite, jobId, bare).agents.filter(({ listIsOver }) => !listIsOver))
}

function lineOf(parts: Part[]) {
  // Of two that work, the one whose step is known says more.
  const [first] = [...parts].sort(
    (a, b) =>
      RANK[a.kind] - RANK[b.kind] ||
      Number(!doingOf(a.list)) - Number(!doingOf(b.list)) ||
      b.at.localeCompare(a.at),
  ) as [Part, ...Part[]]
  const lists = parts.flatMap(({ list }) => list ?? [])
  const todo = lists.map(({ steps }) => steps.filter(({ state }) => state === 'to_do'))
  // One of each agent in turn.
  const next = Array.from({ length: NEXT }, (_, n) => todo.flatMap((steps) => steps[n] ?? []))
  const { kind, agentId, ask, reason, restarted, at, list } = first
  return {
    ...{ kind, agentId, ask, reason, restarted, at, step: doingOf(list)?.text ?? null },
    next: next.flat().slice(0, NEXT).map(({ text }) => text), // prettier-ignore
  }
}
