import type { GoalLine, GoalLineState, GoalLineView } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { GoalRow, Orders } from './store.ts'
import { onTheList, type KnownAgents } from './orders.ts'

// What is known of a line under "Done when". It belongs to one state of the files, and nobody ticks their own work.

const TickSchema = z.object({
  kind: z.enum(['see', 'command']),
  words: z.string(),
  commit_id: z.string(),
  agent_id: z.string().nullable(),
  met: z.int(),
  round: z.int(),
  note: z.string().nullable(),
})
export type Tick = z.infer<typeof TickSchema>

/** `own`: the agents whose word about this goal is a word about their own work. */
export function lineState(
  line: Pick<GoalLine, 'kind' | 'words'>,
  tick: Pick<Tick, 'kind' | 'words' | 'commit_id' | 'agent_id' | 'met'> | null,
  commit: string | null,
  own: ReadonlySet<string>,
): GoalLineState {
  if (!tick || tick.kind !== line.kind || tick.words !== line.words) return 'unchecked'
  if (tick.commit_id !== commit) return 'stale'
  if (tick.met === 0) return 'not_met'
  return tick.agent_id !== null && own.has(tick.agent_id) ? 'says' : 'met'
}

/** Whoever changed files for the goal, sub-agents in the name of theirs, and an agent that works on it alone. */
export function ownWork(sqlite: DatabaseSync, goalId: string, listed: string[]): Set<string> {
  const rows = sqlite
    .prepare('SELECT DISTINCT agent_id FROM goal_parts WHERE goal_id = ? AND changed = 1')
    .all(goalId)
  const ids = z.array(z.object({ agent_id: z.string() })).parse(rows)
  return new Set([...ids.map((row) => row.agent_id), ...(listed.length < 2 ? listed : [])])
}

export function newestTick(sqlite: DatabaseSync, goalId: string, lineId: string): Tick | null {
  const row = sqlite
    .prepare('SELECT * FROM goal_ticks WHERE goal_id = ? AND line_id = ? ORDER BY n DESC LIMIT 1')
    .get(goalId, lineId)
  return row === undefined ? null : TickSchema.parse(row)
}

/** The lines of the orders in force. */
export function lineViews(
  sqlite: DatabaseSync,
  goal: Pick<GoalRow, 'id' | 'commit_id'>,
  { orders }: Orders,
  known: KnownAgents,
): GoalLineView[] {
  const listed = onTheList(orders, known).agents.map(({ agentId }) => agentId)
  const own = ownWork(sqlite, goal.id, listed)
  const nameOf = (id: string) => known.find(({ agentId }) => agentId === id)?.name ?? id
  return orders.doneWhen.map((line) => {
    const tick = newestTick(sqlite, goal.id, line.id)
    const state = lineState(line, tick, goal.commit_id, own)
    const said = state === 'unchecked' ? null : tick
    return {
      ...line,
      state,
      by: said?.agent_id ? nameOf(said.agent_id) : null,
      round: said?.round ?? null,
      note: said?.note ?? null,
    }
  })
}
