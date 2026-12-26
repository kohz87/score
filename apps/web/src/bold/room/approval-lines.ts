import type { Approval, ApprovalClosedReason, Message } from '@score/contract'
import { requestState } from './approval-queue.ts'

// RT.U1-20: the words of the quiet line a refused or ended request leaves, and which requests share one line.

const CLOSED: Record<ApprovalClosedReason, string> = {
  expired: 'Nobody answered in time',
  stopped: 'The agent was stopped before an answer',
  restarted: 'Score restarted before an answer',
  settings_changed: 'The agent’s settings changed before an answer',
  rule_never: 'Your rule for this is “Never” now, so it wasn’t done',
  run_ended: 'The agent’s turn ended before an answer',
  cancelled: 'Something went wrong in Score before an answer',
  call_ended: 'The connector’s call ended before an answer',
}

/** Why a request is over that nobody refused. Only what is known: "no longer waiting" where no cause was given. */
export function endedWords(approval: Approval): string {
  const { closedReason, decision, delivery, status } = approval
  if (delivery === 'unknown' || status === 'unknown')
    return 'Score doesn’t know whether an answer arrived'
  if (closedReason === 'rule_never') return CLOSED.rule_never
  if (delivery === 'not_pending') return 'It was no longer waiting when you answered'
  if (closedReason) return CLOSED[closedReason]
  if (decision?.by === 'timeout' || status === 'expired') return CLOSED.expired
  return 'It ended without an answer'
}

/** The start of the line; the short command follows it. */
export function lineWords(approval: Approval, agentName: string): string {
  if (requestState(approval) === 'ended') return `${endedWords(approval)}: ${agentName},`
  const by = approval.decision?.by
  if (by === 'you') return `You didn’t allow ${agentName}:`
  if (by === 'guardian') return `Guardian didn’t allow ${agentName}:`
  if (by === 'rule') return `A rule didn’t allow ${agentName}:`
  return `${agentName} wasn’t allowed:`
}

const requests = (count: number) => `${count} request${count === 1 ? '' : 's'}`

/** "You didn’t allow 3 requests, 2 no longer waiting": several on one line, never one counted as the other. */
export function foldWords(approvals: readonly Approval[]): string {
  const refused = approvals.filter((approval) => requestState(approval) === 'refused')
  const mine = refused.filter((approval) => approval.decision?.by === 'you').length
  const others = refused.length - mine
  const ended = approvals.length - refused.length
  const said = [
    mine > 0 && `You didn’t allow ${requests(mine)}`,
    others > 0 &&
      (mine > 0 ? `${others} not allowed by others` : `${requests(others)} not allowed`),
    ended > 0 &&
      (refused.length > 0 ? `${ended} no longer waiting` : `${requests(ended)} no longer waiting`),
  ]
  return said.filter(Boolean).join(', ')
}

/** Who answered, for the record: Activity and a run's details. */
export function answerWords(approval: Approval): string {
  const state = requestState(approval)
  if (state === 'waiting') return 'Waiting for you'
  if (state === 'sending') return 'Your answer is on its way'
  if (state === 'checking') return 'Being checked; you aren’t asked'
  if (state === 'ended') return endedWords(approval)
  const { decision } = approval
  const verb = state === 'allowed' ? 'allowed' : 'didn’t allow'
  if (!decision) return state === 'allowed' ? 'Allowed' : 'Not allowed'
  if (decision.by === 'guardian') return `Guardian ${verb} it`
  if (decision.by === 'rule') return `A rule ${verb} it`
  if (decision.by !== 'you') return state === 'allowed' ? 'Allowed elsewhere' : 'Refused elsewhere'
  if (decision.choice === 'session') return 'You allowed it for the job'
  if (decision.choice === 'always') return 'You always allow it'
  return state === 'allowed' ? 'You allowed it' : 'You didn’t allow it'
}

/** When it was answered or ended, as far as anybody knows. */
export const answeredAt = (approval: Approval) => approval.decision?.at ?? null

export const approvalIdsOf = (message: Pick<Message, 'parts'>) =>
  message.parts.flatMap((part) => (part.kind === 'approval' ? [part.approvalId] : []))

/** The message holds nothing but permission requests. */
export const onlyRequests = (message: Message) =>
  !message.streaming &&
  message.parts.length > 0 &&
  message.parts.every((part) => part.kind === 'approval')

/**
 * Which message draws the lines of which requests. Messages in a row that hold only requests of one topic share the first
 * one's place, so their lines can fold and a card that waits among them keeps its place while they are answered.
 */
export function requestRuns(messages: readonly Message[]): Map<string, string[]> {
  const runs = new Map<string, string[]>()
  let open: { job: string | null | undefined; ids: string[] } | null = null
  for (const message of messages) {
    const ids = approvalIdsOf(message)
    const only = onlyRequests(message)
    if (only && open && open.job === message.jobId) {
      open.ids.push(...ids)
      continue
    }
    open = only ? { job: message.jobId, ids: [...ids] } : null
    if (ids.length > 0) runs.set(message.id, open?.ids ?? ids)
  }
  return runs
}

/** The message whose place a request's card takes: the first of its run. */
export function placeOf(runs: ReadonlyMap<string, string[]>, id: string): string | undefined {
  for (const [message, ids] of runs) if (ids.includes(id)) return message
  return undefined
}

/** The requests that leave a line. */
export const leavesLine = (approval: Approval) =>
  ['refused', 'ended'].includes(requestState(approval))
