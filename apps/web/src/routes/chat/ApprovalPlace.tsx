import type { Approval, ApprovalChoice } from '@score/contract'
import { useId, type ReactNode } from 'react'
import { approvalChip } from '../../live/resolved.ts'
import { ResolvedChip } from '../../live/ResolvedChip.tsx'
import {
  approvalKind,
  approvalReasons,
  canApprove,
  isLongCall,
  jobGrant,
  placeLine,
  UNKNOWN_PLACE,
  waitsUntil,
} from './score-approval-model.ts'
import './score-approval.css'
import '../../bold/bold-score-approval.css'

/**
 * What every card of a Score agent's question holds, whichever card it is drawn in (chat, Needs you, a room, Watch): the
 * whole call, why it asks, where it would run and until when, and the answers. All of it is text, and all of it is
 * protected: no look can hide or reword a line (invariants R3-16a to c).
 */
export function ScoreApprovalParts({
  approval,
  agentName,
  head,
  busy,
  error,
  decide,
}: {
  approval: Approval
  agentName: string
  /** The card's own head, where it has one (with the agent's glyph and the job). */
  head?: ReactNode
  busy: boolean
  error: string | null
  decide: (choice: ApprovalChoice) => unknown
}) {
  const grantId = useId()
  const sending = busy || approval.delivery === 'intent' || approval.delivery === 'delivering'
  const chip = sending ? null : approvalChip(approval)
  const retrying = approval.actionable && approval.delivery === 'failed'
  const waits = approval.actionable && (sending || retrying || chip === null)
  const place = placeLine(approval)
  const reasons = approvalReasons(approval)
  const grant = jobGrant(approval)
  const until = waits ? waitsUntil(approval) : null
  const long = isLongCall(approval.command)
  const answer = (choice: ApprovalChoice) => ({
    type: 'button' as const,
    'data-protected': 'any',
    disabled: sending,
    onClick: () => void decide(choice),
  })
  return (
    <>
      {head ?? (
        <span className="score-approval-head">
          <b>{agentName}</b> {waits ? 'needs you' : 'asked you'} · {approvalKind(approval)}
        </span>
      )}
      {approval.command !== '' && (
        <div
          className="score-approval-call"
          data-protected="block"
          data-long={long || undefined}
          // A long call scrolls inside the card, so the keyboard has to reach it.
          {...(long ? { tabIndex: 0, role: 'group', 'aria-label': 'The whole call' } : {})}
        >
          <code dir="ltr">{approval.command}</code>
          {long && <span className="score-approval-end">End of the call</span>}
        </div>
      )}
      {reasons.length > 1 ? (
        <ul className="score-approval-why" data-protected="any" aria-label="Why it asks">
          {reasons.map((reason, index) => (
            <li key={index}>{reason}</li>
          ))}
        </ul>
      ) : (
        reasons.length === 1 && (
          <p className="score-approval-why" data-protected="any">
            {reasons[0]}
          </p>
        )
      )}
      <p className="score-approval-place" data-protected="any" data-unknown={!place || undefined}>
        {place ?? UNKNOWN_PLACE}
      </p>
      {until && (
        <p className="score-approval-until" data-protected="any">
          {until}
        </p>
      )}
      {waits && (
        <div className="score-approval-answers" data-protected="flex">
          {approval.choices.includes('once') && canApprove(approval) && (
            <button className="btn" {...answer('once')}>
              Approve
            </button>
          )}
          {grant && (
            <button className="btn ghost" aria-describedby={grantId} {...answer('session')}>
              Always for this job
            </button>
          )}
          {approval.choices.includes('deny') && (
            <button className="btn ghost" {...answer('deny')}>
              Don’t
            </button>
          )}
        </div>
      )}
      {waits && grant && (
        <p className="score-approval-grant" data-protected="any" id={grantId}>
          Always for this job covers: {grant}
        </p>
      )}
      {!waits && !sending && chip === null && (
        <p className="score-approval-note">This can’t be answered right now.</p>
      )}
      {(sending || chip) && (
        <span className="score-approval-outcome" role="status">
          {sending ? 'Sending…' : <ResolvedChip chip={chip!} />}
        </span>
      )}
      {retrying && !sending && (
        <p className="score-approval-note">Couldn’t deliver your answer. Try again.</p>
      )}
      {error && (
        <p className="score-approval-note" role="alert">
          {error}
        </p>
      )}
    </>
  )
}
