import type { GoalWork } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { HttpError } from '../../../errors.ts'
import { readAgent } from '../../agents.ts'
import { findGoal, ordersInForce } from '../store.ts'
import { roundIsOpen } from './round-end.ts'
import { openStep, roundEnds, runOfStep, workOfGoal, wordsLeft } from './store.ts'

const TURN_MINUTES = 30

/** What the strip, the lines in the chat and the panel show beside the card. */
export function goalWork(sqlite: DatabaseSync, id: string): GoalWork {
  const goal = findGoal(sqlite, id)
  if (!goal) throw new HttpError(404, 'not_found', 'Couldn’t find that goal.')
  const work = workOfGoal(sqlite, id)
  const step = openStep(sqlite, id)
  const { starts } = ordersInForce(sqlite, goal).orders
  const long = sqlite.prepare('SELECT long_work FROM coding_agents WHERE id = ?').get(starts)
  const at = work && sqlite.prepare('SELECT room_id FROM goal_rooms WHERE job_id = ?').get(work.job_id) // prettier-ignore
  const now = (): GoalWork['now'] => {
    if (goal.state !== 'running') return null
    if (step)
      return {
        ...{ kind: 'agent', agentId: step.agent_id },
        name: readAgent(sqlite, step.agent_id)?.name ?? step.agent_id,
        runId: step.turn_id === null ? null : (runOfStep(sqlite, step.turn_id)?.runId ?? null),
      }
    return roundIsOpen(sqlite, goal) ? { kind: 'checks' } : null
  }
  return {
    ...{ id, long: long?.['long_work'] === 1, turnMinutes: TURN_MINUTES },
    copy: work?.branch ? { branch: work.branch, note: work.note } : null,
    ...{ files: work?.files ?? [], filesLeft: work?.files_left ?? 0 },
    rounds: roundEnds(sqlite, id).map((end) => ({
      ...{ round: end.round, words: end.words, files: end.files },
      ...{ startedAt: end.started_at, endedAt: end.ended_at },
    })),
    now: now(),
    chat: work && at ? { roomId: String(at['room_id']), jobId: work.job_id } : null,
    unread: goal.state === 'ended' ? 0 : wordsLeft(sqlite, id).length,
  }
}
