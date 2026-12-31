import { HOME_WORK_MOST, type HomeWork, type HomeWorkLine } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { chatName } from '../plain-names.ts'
import { isChatShown } from '../shown-chats.ts'
import { failuresOf } from './failures.ts'
import { countsOf, readList } from './lists.ts'
import { pausesOf } from './pauses.ts'
import { liveState, standingsOf, type Known } from './standing.ts'
import type { KeptList, Step } from './step-list.ts'
import { doesNow, liveTurns, openAsks, type LiveTurn } from './turns.ts'

// The work of all chats, for Home (decision 260). It begins with what is at work, waits or failed, each found by an index, so chats at
// rest cost nothing however many there are.

const NEXT = 4

/** One thing that a chat's line can be about; the most pressing one is what it says. */
type Part = Pick<
  HomeWorkLine,
  'kind' | 'agentId' | 'ask' | 'askKind' | 'reason' | 'at' | 'restarted'
> & {
  list: KeptList | null
  /** Of a turn that has begun and waits for nobody. */
  runId?: string | null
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
  const known: Known = { turns: liveTurns(sqlite), asks, failures: failuresOf(sqlite) }
  for (const turn of known.turns) {
    const ask = turn.runId === null ? null : (asks.get(turn.runId) ?? null)
    const list = listOf(turn)
    const state = liveState(turn, ask)
    const kind = state === 'asks' ? 'asks' : 'works'
    const since = kind === 'asks' ? ask?.at : doingOf(list)?.startedAt
    put(turn.jobId, {
      ...{
        kind,
        agentId: turn.agentId,
        ask: ask?.text ?? null,
        askKind: ask?.kind ?? null,
        reason: null,
        restarted: false,
        list,
      },
      at: since ?? turn.startedAt ?? turn.createdAt,
      runId: state === 'works' ? turn.runId : null,
    })
  }
  for (const { jobId, pause } of pausesOf(sqlite)) {
    const { agentId, text: ask, reason, at: since } = pause
    put(jobId, {
      kind: 'asks',
      agentId,
      ask,
      askKind: null,
      reason,
      restarted: false,
      at: since,
      list: null,
    })
  }
  const own = sqlite.prepare('SELECT list FROM work_lists WHERE run_id = ?')
  for (const { jobId, agentId, runId, at: since, status } of known.failures) {
    const row = own.get(runId)
    const list = row ? readList(row['list']) : null
    const restarted = status === 'interrupted'
    put(jobId, {
      kind: 'failed',
      agentId,
      ask: null,
      askKind: null,
      reason: null,
      restarted,
      at: since,
      list,
    })
  }
  // Between two turns of a goal Score itself looks, or it waits for a limit.
  const left = sqlite.prepare(
    'SELECT list FROM work_lists WHERE job_id = ? AND work = ? ORDER BY started_at DESC, rowid DESC LIMIT 1',
  )
  for (const row of sqlite
    .prepare("SELECT id, round, job_id, updated_at FROM goals WHERE state = 'running'")
    .all()) {
    const jobId = String(row['job_id'])
    if (chats.has(jobId)) continue
    const last = left.get(jobId, `goal:${String(row['id'])}:${String(row['round'])}`)
    const list = last ? readList(last['list']) : null
    const waits = list && { ...list, steps: list.steps.map((step) => step.state === 'doing' ? { ...step, state: 'to_do' as const } : step) } // prettier-ignore
    put(jobId, { kind: 'works', agentId: null, ask: null, askKind: null, reason: null, restarted: false, at: String(row['updated_at']), list: waits }) // prettier-ignore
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
      {
        ...names,
        title: row['is_default'] === 1 ? null : String(row['title']),
        ...lineOf(sqlite, parts),
      },
    ]
  })
  lines.sort(byRank)
  const count = (kind: HomeWorkLine['kind']) => lines.filter((line) => line.kind === kind).length
  const shown = lines.slice(0, HOME_WORK_MOST)
  const countIn = countsIn(sqlite, shown.map(({ jobId }) => jobId), known) // prettier-ignore
  return {
    ...{ at, counts: { asks: count('asks'), failed: count('failed'), works: count('works') } },
    lines: shown.map((line) => ({ ...line, ...countIn(line.jobId) })),
    linesLeft: lines.length - shown.length,
  }
}

/** As the chat itself counts, without what an earlier request left there. */
function countsIn(sqlite: DatabaseSync, jobIds: string[], known: Known) {
  const chats = standingsOf(sqlite, jobIds, known)
  return (jobId: string) => {
    const counts = { done: 0, total: 0 }
    const { agents, heads } = chats.get(jobId)!
    for (const { agentId, work } of agents) {
      const head = heads.get(agentId)
      if (head?.work !== work) continue
      const { done, total } = countsOf(readList(head.list))
      counts.done += done
      counts.total += total
    }
    return counts
  }
}

function lineOf(sqlite: DatabaseSync, parts: Part[]) {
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
  const { kind, agentId, ask, askKind, reason, restarted, at, list, runId } = first
  const step = doingOf(list)?.text ?? null
  return {
    ...{ kind, agentId, ask, askKind, reason, restarted, at, step },
    ...(step === null && runId ? { now: doesNow(sqlite, runId) } : {}),
    next: next.flat().slice(0, NEXT).map(({ text }) => text), // prettier-ignore
  }
}
