import type { Message } from '@score/contract'
import { useStreamQuery } from '../../data/query-client.ts'
import { questionsQuery } from '../../data/question-queries.ts'
import { requestState } from '../../bold/room/approval-queue.ts'
import { approvalsQuery } from './queries.ts'

/** What a reply's run waits for from the person: a pending approval or question of that very run, else null. */
export function useWaitsForYou(message: Message): 'approval' | 'question' | null {
  const { data: approvals } = useStreamQuery(approvalsQuery)
  const questions = useStreamQuery(questionsQuery).data
  const runId = message.refs.find((ref) => ref.kind === 'run')?.runId
  if (!runId) return null
  const asksLeave = approvals?.some(
    (approval) =>
      approval.status === 'pending' &&
      requestState(approval) !== 'sending' &&
      approval.refs.some((ref) => ref.kind === 'run' && ref.runId === runId),
  )
  if (asksLeave) return 'approval'
  const asks = questions?.some(
    (question) => question.status === 'pending' && question.runId === runId,
  )
  return asks ? 'question' : null
}
