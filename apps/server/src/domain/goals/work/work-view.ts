import type { GoalWork } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { HttpError } from '../../../errors.ts'
import { worksLong } from '../../../runtimes/coding/store.ts'
import { readAgent } from '../../agents.ts'
import { findGoal, ordersInForce } from '../store.ts'
import type { ApiPriceOf } from '../../prices/api-price.ts'
import { findingsOf } from './findings.ts'
import { answerOf, type Answer } from './answer.ts'
import { goalUse } from './goal-use.ts'
import { roundIsOpen } from './round-end.ts'
import {
  openStep,
  readyNotes,
  roundEnds,
  runOfStep,
  workOfGoal,
  wordsLeft,
  type WorkRow,
} from './store.ts'

const TURN_MINUTES = 30

/** Whether the next goal of the chat could take over what may not go on, and what became of that copy. */
export function cleanOf(sqlite: DatabaseSync, { root, holds_brought }: WorkRow) {
  if (holds_brought === 0 || root === null) return null
  const copy = sqlite.prepare('SELECT set_aside_at FROM work_copies WHERE root = ?').get(root)
  if (!copy) return null
  return copy['set_aside_at'] === null ? 'offered' : 'done'
}

/** What the strip, the lines in the chat and the panel show beside the card. */
const shownAnswer = (answer: Answer | null) => answer && { text: answer.text, round: answer.round }

export function goalWork(
  sqlite: DatabaseSync,
  id: string,
  priceOf: ApiPriceOf = () => ({ usd: null, atMost: false }),
  appRuns: (goalId: string) => boolean = () => false,
): GoalWork {
  const goal = findGoal(sqlite, id)
  if (!goal) throw new HttpError(404, 'not_found', 'Couldn’t find that goal.')
  const work = workOfGoal(sqlite, id)
  const step = openStep(sqlite, id)
  const { starts, screens } = ordersInForce(sqlite, goal).orders
  const at = work && sqlite.prepare('SELECT room_id FROM goal_rooms WHERE job_id = ?').get(work.job_id) // prettier-ignore
  /** Not for a plan's limit. */
  const waits = goal.state === 'running' && work?.wait_is_short === 1 && work.wait_until !== null
  const now = (): GoalWork['now'] => {
    if (work?.doing && (goal.state === 'running' || goal.state === 'waiting')) return work.doing
    if (goal.state !== 'running') return null
    const run = step && step.turn_id !== null ? runOfStep(sqlite, step.turn_id) : null
    if (step)
      return {
        ...{ kind: 'agent', agentId: step.agent_id },
        name: readAgent(sqlite, step.agent_id)?.name ?? step.agent_id,
        ...{ runId: run?.runId ?? null, waits: run?.asks ?? false },
      }
    return roundIsOpen(sqlite, goal) ? { kind: 'checks' } : null
  }
  const unread = goal.state === 'ended' ? [] : wordsLeft(sqlite, id)
  return {
    ...{ id, long: worksLong(sqlite, starts), turnMinutes: TURN_MINUTES },
    copy: work?.branch
      ? {
          ...{ branch: work.branch, note: work.note, mergedInto: work.merged_into },
          ...{ startClean: cleanOf(sqlite, work), ready: readyNotes(work) },
        }
      : null,
    ...{ files: work?.files ?? [], filesLeft: work?.files_left ?? 0 },
    rounds: roundEnds(sqlite, id).map((end) => ({
      ...{ round: end.round, words: end.words, files: end.files },
      ...{ startedAt: end.started_at, endedAt: end.ended_at, notSaved: end.not_saved },
    })),
    now: now(),
    waitsUntil:
      work?.wait_is_short === 0 && (goal.state === 'running' || goal.pause_reason === 'limit')
        ? work.wait_until
        : null,
    waitsShort: waits && work.wait_memory === null,
    waitsMemory: waits ? work.wait_memory : null,
    chat: work && at ? { roomId: String(at['room_id']), jobId: work.job_id } : null,
    ...{ unread: unread.length, unreadIds: unread.map((one) => one.message_id) },
    ...{ leftBehind: work?.left_behind ?? [], notSaved: work?.not_saved ?? [], held: work?.held ?? [] }, // prettier-ignore
    use: work ? goalUse(sqlite, id, priceOf) : null,
    findings: findingsOf(sqlite, goal),
    ...(goal.state === 'ended' ? { answer: shownAnswer(answerOf(sqlite, id)) } : {}),
    app: Object.keys(screens).length === 0 ? null : appRuns(id) ? 'running' : 'stopped',
  }
}
