import { isPersonalRuntime } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { startsAlone, waitingBehind, type StartsAlone } from '../domain/score-tasks/chain.ts'
import { needTask, readTaskRow } from '../domain/score-tasks/rows.ts'
import { HttpError } from '../errors.ts'
import { getCodingAgent } from '../runtimes/coding/store.ts'

/**
 * Why the agent can't start work that begins so, when nobody may be watching; null: it can (decision 229). It is the rule its
 * program has for the work of a schedule or from outside, asked before the choice is stored and not only when it comes.
 */
export function unwatchedRefusal(
  sqlite: DatabaseSync,
  agentId: string,
  { n, how }: StartsAlone,
): string | null {
  const agent = getCodingAgent(sqlite, agentId)
  if (!agent || !isPersonalRuntime(agent.runtime)) return null
  if (how === 'outside')
    return `${agent.name} works only for you, so it can’t go on after T-${n}, which was started from outside Score. Choose another agent, or start this yourself.`
  if (agent.maySchedule) return null
  const what = n === null ? 'start at a set time' : `go on after T-${n}, which starts by itself`
  return `${agent.name} may not work on schedules, so it can’t ${what}. Allow “May work on schedules” on its page, under Access, or start this yourself.`
}

function check(sqlite: DatabaseSync, taskId: string, before = ''): void {
  const agentId = readTaskRow(sqlite, taskId)?.assignee
  const alone = agentId == null ? null : startsAlone(sqlite, taskId)
  const refusal = alone && unwatchedRefusal(sqlite, agentId!, alone)
  if (refusal) throw new HttpError(422, 'not_on_schedules', before + refusal)
}

/**
 * After a write that chose when the task starts or who does it; throwing takes the write back. `was`: how it began by itself
 * before the write. When only now it does, so do the tasks that wait for it, and theirs are asked too.
 */
export function assertStartsUnwatched(
  sqlite: DatabaseSync,
  taskId: string,
  was: StartsAlone | null = null,
): void {
  check(sqlite, taskId)
  if (was !== null || startsAlone(sqlite, taskId) === null) return
  for (const id of waitingBehind(sqlite, taskId))
    check(sqlite, id, `T-${needTask(sqlite, id).n} waits for this task. `)
}
