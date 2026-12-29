import type { DatabaseSync } from 'node:sqlite'
import { TOO_FAST } from '../../../runtimes/coding/launch-pace.ts'
import type { GoalRow } from '../store.ts'
import { usedUp } from './limit.ts'
import { COUNTS, runOfStep, type StepRow } from './store.ts'

// What a round can't count as its turns still has an end (decision 257): a turn that failed, was stopped, ran out of time or had no
// memory for the app is given again, but not for ever. Then the goal pauses, and "Go on" begins to count anew. A turn that was cut
// after it had done something is no reason to stop: long work has dozens of them. Waiting for the plan counts for nothing at all.

/** All turns of a round, of whatever kind. */
export const MOST_STEPS = 60
/** Turns of one agent in a round that came to nothing. */
export const MOST_REPEATS = 5

/** The person says that it is worth going on. */
export const countAnew = (sqlite: DatabaseSync, goalId: string) =>
  sqlite
    .prepare(
      `UPDATE goal_work SET repeats_after =
         (SELECT coalesce(max(n), 0) FROM goal_steps WHERE goal_id = ?1 AND state = 'read') WHERE goal_id = ?1`,
    )
    .run(goalId)

/** What a turn that has ended is worth to the brake, however it ended. `tree`, `head`: the files and the newest commit after it. */
export function weigh(
  sqlite: DatabaseSync,
  { step, tree, head, why }: { step: StepRow; tree: string; head: string | null; why: string | null }, // prettier-ignore
  now: string,
): void {
  const isWhole = step.status === 'completed'
  const at = { turnId: step.turn_id, agentId: step.agent_id, why }
  const waited = !isWhole && step.halted === 0 && usedUp(sqlite, at, now) !== null
  const moved =
    tree !== step.tree ||
    (head !== null && step.head !== null && head !== step.head) ||
    // The answer of a whole one is worth what its turn is.
    (!isWhole && (step.reply ?? '').trim() !== '')
  sqlite
    .prepare('UPDATE goal_steps SET worth = ? WHERE n = ?')
    .run(waited ? 'waited' : moved ? 'moved' : null, step.n)
}

/** Why the round may not go on by itself; null: it may. */
export function brakeOf(
  sqlite: DatabaseSync,
  goal: Pick<GoalRow, 'id' | 'round'>,
  agent: { id: string; name: string },
): string | null {
  const all = sqlite
    .prepare(
      `SELECT s.agent_id AS agent, s.turn_id AS turn, s.worth, ${COUNTS} AS counts, s.n > w.repeats_after AS fresh
       FROM goal_steps s JOIN goal_parts p ON p.id = s.part_id JOIN goal_work w ON w.goal_id = p.goal_id
       WHERE p.goal_id = ? AND p.round = ? AND s.state = 'read' AND s.turn_id IS NOT NULL`,
    )
    .all(goal.id, goal.round)
  const steps = all.filter(({ fresh, worth }) => fresh === 1 && worth !== 'waited')
  if (steps.length >= MOST_STEPS) {
    const since = all.some(({ fresh }) => fresh === 0) ? ' since you pressed “Go on”' : ''
    const rest = all.some(({ fresh, worth }) => fresh === 1 && worth === 'waited')
      ? ' Turns that only met your plan’s limit aren’t counted.'
      : ''
    return `Score has given ${MOST_STEPS} turns in round ${goal.round}${since}, the most without asking you.${rest}`
  }
  // One that Score itself held back never began: it only waits longer.
  const began = (turn: unknown) =>
    runOfStep(sqlite, String(turn))?.why?.startsWith(TOO_FAST) !== true
  const inVain = steps.filter(
    ({ agent: id, counts, worth, turn }) =>
      id === agent.id && counts === 0 && worth === null && began(turn),
  )
  return inVain.length >= MOST_REPEATS
    ? `${agent.name} has had ${MOST_REPEATS} turns in this round that came to nothing: no file changed, no commit and no answer that Score could use.`
    : null
}
