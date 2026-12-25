import type { Approval } from '@score/contract'
import { needsItsCard } from '../../routes/chat/approval-list-model.ts'
import { canApprove, isScoreApproval, jobGrant } from '../../routes/chat/score-approval-model.ts'

// RT.U1-20: what a permission request draws in a chat. One whole card for one waiting request, a count and a list for
// the others, a quiet line for one that was refused or ended, nothing for one that was allowed. Pure, so that every
// order of arriving and ending can be tried.

export type RequestState =
  /** Asks the person. */
  | 'waiting'
  /** An answer is on its way: it asks nothing, and nothing is claimed about it. */
  | 'sending'
  | 'allowed'
  | 'refused'
  /** Over without an answer that counted. */
  | 'ended'
  /** Guardian or a rule looks at it; the person isn't asked. */
  | 'checking'

export function requestState(approval: Approval): RequestState {
  const { decision, delivery, phase, status } = approval
  if (delivery === 'intent' || delivery === 'delivering') return 'sending'
  const byOther = decision && decision.by !== 'you' && decision.by !== 'timeout'
  // The person's answer came too late, or nobody knows: only somebody else's answer can have counted.
  if ((delivery === 'not_pending' || delivery === 'unknown') && !byOther) return 'ended'
  if (delivery === 'failed' && phase === 'human_pending') return 'waiting'
  if (decision) {
    if (decision.by === 'timeout') return 'ended'
    return decision.choice === 'deny' ? 'refused' : 'allowed'
  }
  if (status === 'approved') return 'allowed'
  if (status === 'denied') return 'refused'
  if (status === 'pending') return phase === 'human_pending' ? 'waiting' : 'checking'
  return 'ended'
}

/** Oldest first; the id settles requests of the same moment, so the order never flips. */
export const byAge = (a: Approval, b: Approval) =>
  a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)

export interface Queue<T> {
  /** The one drawn whole. */
  current: T
  /** Its place, from 1. */
  place: number
  total: number
  others: T[]
}

/** The oldest is drawn whole, unless the person stepped to another one that still waits. */
export function queueOf<T extends { id: string }>(
  waiting: readonly T[],
  stepped: string | null,
): Queue<T> | null {
  const found = waiting.findIndex((item) => item.id === stepped)
  const index = Math.max(found, 0)
  const current = waiting[index]
  if (!current) return null
  return {
    current,
    place: index + 1,
    total: waiting.length,
    others: waiting.filter((item) => item !== current),
  }
}

/** Where the queue stands after `id` was answered: at the one after it, else at the oldest (null). */
export function afterAnswer(waiting: readonly { id: string }[], id: string): string | null {
  const index = waiting.findIndex((item) => item.id === id)
  return index < 1 ? null : (waiting[index + 1]?.id ?? null)
}

/** Whether something that was drawn may now stand elsewhere: only new ones at the end leave every button where it was. */
export const moved = (before: readonly string[], now: readonly string[]) =>
  before.some((id, index) => now[index] !== id)

/** How long a card must have been on screen before a press on it counts. */
export const SETTLE_MS = 500

const LONGEST = 60
/** The command on one line, for a row or a line that opens the whole of it. */
export function shortCommand({ command, title }: Pick<Approval, 'command' | 'title'>): string {
  return (command.trim() || title).replace(/\s+/g, ' ').trim()
}

/**
 * Whether a row of the list shows everything the card would, so that Allow may stand on it. A Score agent's card also
 * says where the call runs and why it asks (invariant R3-16a), which a row has no room for.
 */
export function rowShowsAll(approval: Approval): boolean {
  const { command } = approval
  return (
    !isScoreApproval(approval) &&
    command !== '' &&
    command.length <= LONGEST &&
    command === shortCommand(approval) &&
    !/\p{C}/u.test(command)
  )
}

/**
 * The requests one "Allow all" may answer: all that wait, when they are one agent's, of one kind, and the server says of
 * each that the same words cover it for the whole job. Null: it isn't offered. A Hermes request never says what a wider
 * yes would cover, so nothing proves that those are alike.
 */
export function allowAll(waiting: readonly Approval[]): readonly Approval[] | null {
  const first = waiting[0]
  if (!first || waiting.length < 2) return null
  const grant = jobGrant(first)
  const alike = (approval: Approval) =>
    isScoreApproval(approval) &&
    // What has a list is read and ticked on its own card.
    !needsItsCard(approval) &&
    approval.actionable &&
    approval.delivery === 'none' &&
    approval.choices.includes('once') &&
    canApprove(approval) &&
    approval.agentId === first.agentId &&
    approval.subagentId === first.subagentId &&
    approval.title === first.title &&
    jobGrant(approval) === grant
  return grant !== null && waiting.every(alike) ? waiting : null
}
