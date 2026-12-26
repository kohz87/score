import type { Approval, ApprovalChoice, ApprovalClosedReason } from '@score/contract'

// PLAN 5.39: a decision does not vanish. It becomes a compact chip where the question was.

export type ChipTone = 'ok' | 'no' | 'neutral'
export type Chip = { tone: ChipTone; text: string; at: string | null }

export const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })

/** What you chose, as the chip says it. */
export const YOUR_CHOICE: Record<ApprovalChoice, string> = {
  once: 'Approved by you',
  session: 'Approved for this session',
  always: 'Always allowed',
  deny: 'Rejected',
}

const toneOf = (choice: ApprovalChoice): ChipTone => (choice === 'deny' ? 'no' : 'ok')

/** What the person answered a Score agent. Never "approved": the server says that the answer counted, not that the tool ran. */
const SCORE_ANSWER: Record<ApprovalChoice, string> = {
  once: 'You allowed this once',
  session: 'You allowed this for the job',
  always: 'You allowed this',
  deny: 'You didn’t allow this',
}
export const TOO_LATE = 'This was no longer waiting, so nothing was run.'
const HOUR_MS = 3_600_000
/** Why nobody was asked any more. `expired` has words of its own. */
const CLOSED: Record<Exclude<ApprovalClosedReason, 'expired'>, string> = {
  stopped: 'The agent was stopped before you answered, so nothing was run.',
  restarted: 'Score restarted before you answered, so nothing was run.',
  settings_changed: 'The agent’s settings changed before you answered, so nothing was run.',
  rule_never: 'Your rule for this is “Never” now, so it wasn’t done.',
  run_ended: 'The agent’s turn ended before you answered, so nothing was run.',
  cancelled: 'Something went wrong in Score, so this was closed and nothing was run.',
  call_ended: 'The connector’s call ended before you answered, so no answer was sent.',
}

/** The end of a Score agent's question. Without a reason from the server, every cause there is stands here. */
function scoreChip(approval: Approval): Chip | null {
  const { closedReason, decision, delivery, status } = approval
  if (delivery === 'intent' || delivery === 'delivering') return null
  const neutral = (text: string): Chip => ({ tone: 'neutral', text, at: decision?.at ?? null })
  if (closedReason === 'rule_never') return neutral(CLOSED.rule_never)
  if (delivery === 'not_pending') return neutral(TOO_LATE)
  if (delivery === 'unknown') return neutral('Score doesn’t know whether your answer arrived.')
  if (delivery === 'failed') return null
  if (decision)
    return decision.by === 'you'
      ? { tone: toneOf(decision.choice), text: SCORE_ANSWER[decision.choice], at: decision.at }
      : neutral('This was answered somewhere else.')
  if (status === 'expired') {
    const waited = Date.parse(approval.expiresAt ?? '') - Date.parse(approval.createdAt)
    return neutral(
      Math.abs(waited - HOUR_MS) < 60_000
        ? 'Nobody answered within an hour.'
        : 'Nobody answered in time.',
    )
  }
  if (status === 'withdrawn')
    return neutral(
      closedReason && closedReason !== 'expired'
        ? CLOSED[closedReason]
        : 'This ended without an answer: the agent was stopped, its settings changed or Score restarted.',
    )
  return status === 'pending' ? null : neutral('This is no longer waiting.')
}

/** The chip of an approval that has an outcome, or null while it is still open (or being delivered). */
export function approvalChip(approval: Approval): Chip | null {
  if (approval.origin === 'score-agent') return scoreChip(approval)
  const { decision } = approval
  if (approval.delivery === 'not_pending')
    return { tone: 'neutral', text: 'Answered elsewhere', at: decision?.at ?? null }
  if (approval.delivery === 'unknown')
    return { tone: 'neutral', text: 'May have been answered', at: decision?.at ?? null }
  if (approval.delivery === 'intent' || approval.delivery === 'delivering') return null
  if (decision) {
    const verb = decision.choice === 'deny' ? 'denied' : 'approved'
    const text =
      decision.by === 'you'
        ? YOUR_CHOICE[decision.choice]
        : decision.by === 'guardian'
          ? `Guardian ${verb} this`
          : decision.by === 'rule'
            ? `A rule ${verb} this`
            : decision.by === 'timeout'
              ? 'Timed out'
              : `Answered elsewhere (${verb})`
    return {
      tone: decision.by === 'timeout' ? 'neutral' : toneOf(decision.choice),
      text,
      at: decision.at,
    }
  }
  if (approval.status === 'expired') return { tone: 'neutral', text: 'Expired', at: null }
  if (approval.status === 'withdrawn') return { tone: 'neutral', text: 'Withdrawn', at: null }
  if (approval.status === 'unknown')
    return { tone: 'neutral', text: 'May have been answered', at: null }
  return null
}

/** The chip of a gate that was decided (a gate is only ever decided by you); null while open, withdrawn or unknown. */
export function gateChip(gate: {
  status: 'open' | 'approved' | 'rejected' | 'withdrawn'
  decidedAt: string | null
}): Chip | null {
  if (gate.status === 'approved') return { tone: 'ok', text: YOUR_CHOICE.once, at: gate.decidedAt }
  if (gate.status === 'rejected') return { tone: 'no', text: YOUR_CHOICE.deny, at: gate.decidedAt }
  return null
}
