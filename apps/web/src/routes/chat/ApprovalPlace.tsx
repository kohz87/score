import {
  isPhone,
  listFacts,
  otherReasons,
  type Approval,
  type ApprovalChoice,
} from '@score/contract'
import { useId, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { approvalChip, clock } from '../../live/resolved.ts'
import { ResolvedChip } from '../../live/ResolvedChip.tsx'
import {
  needsItsCard,
  refusedAlways,
  shownCalls,
  unsentTicks,
  type ListPress,
} from './approval-list-model.ts'
import { AlwaysForAgent } from './AlwaysForAgent.tsx'
import { ListAnswers } from './ApprovalList.tsx'
import { ListedCalls } from './ListedCall.tsx'
import {
  approvalKind,
  approvalReasons,
  boxReasons,
  boxFacts,
  boxWords,
  canApprove,
  isLongCall,
  jobGrant,
  placeLine,
  programFacts,
  UNKNOWN_PLACE,
  waitsUntil,
} from './score-approval-model.ts'
import { boxEnd, BoxWords } from './BoxWords.tsx'
import './score-approval.css'
import '../../bold/bold-score-approval.css'

/** The whole call. One that doesn't fit scrolls inside the card, and then says where it ends and takes the keyboard. */
function WholeCall({
  command,
  opens = false,
}: {
  command: string
  /** A file can be hundreds of lines: the box can be opened to its full height. */
  opens?: boolean
}) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const [hidden, setHidden] = useState(false)
  // Only the drawn card knows what its width, tabs and wide letters make of the text; the guess covers the time before.
  useLayoutEffect(() => {
    const outer = box.current
    const text = outer?.firstElementChild
    if (!outer || !(text instanceof HTMLElement)) return
    const measure = () => {
      const { paddingTop, paddingBottom } = getComputedStyle(outer)
      const room =
        outer.clientHeight - (parseFloat(paddingTop) || 0) - (parseFloat(paddingBottom) || 0)
      setHidden(text.offsetHeight > room + 1)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const watcher = new ResizeObserver(measure)
    watcher.observe(outer)
    watcher.observe(text)
    return () => watcher.disconnect()
  }, [command])
  const long = hidden || isLongCall(command)
  const call = (
    <div
      ref={box}
      className="score-approval-call"
      data-protected="block"
      data-long={long || undefined}
      data-open={open || undefined}
      {...(long ? { tabIndex: 0, role: 'group', 'aria-label': 'The whole call' } : {})}
    >
      <code dir="ltr">{command}</code>
      {long && <span className="score-approval-end">End of the call</span>}
    </div>
  )
  if (!opens) return call
  const lines = command.split('\n').length
  return (
    <>
      {call}
      {(long || open) && (
        <button
          type="button"
          className="score-approval-open"
          data-protected="any"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? 'Show less' : lines > 1 ? `Show all ${lines} lines` : 'Show all of it'}
        </button>
      )}
    </>
  )
}

/** Where an answer stands: what `useApprovalDecision` gives. */
interface Answering {
  posted: Approval | null
  busy: boolean
  error: string | null
  decide: (choice: ApprovalChoice, list?: ListPress) => unknown
}

/** The one card of a Score agent's question: chat, a room, a screen and Watch draw this and give only its place. */
export function ScoreApprovalCard({
  approval: known,
  answering: { posted, busy, error, decide },
  agentName,
  label = 'Approval needed',
  className,
  cardRef,
}: {
  approval: Approval
  answering: Answering
  agentName: string
  label?: string
  className?: string
  cardRef?: Ref<HTMLDivElement>
}) {
  // The answer to the POST is fresher than the list until the stream catches up.
  const approval = posted && known.delivery === 'none' ? posted : known
  const open =
    busy ||
    (approval.actionable && (approval.delivery === 'failed' || approvalChip(approval) === null))
  return (
    <div
      ref={cardRef}
      data-protected="flex"
      className={`${className} score-approval${open ? '' : ' chat-approval--done'}`}
      role="group"
      aria-label={label}
    >
      <ScoreApprovalParts {...{ approval, agentName, busy, error, decide }} />
    </div>
  )
}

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
  decide: (choice: ApprovalChoice, list?: ListPress) => unknown
}) {
  const grantId = useId()
  const sending = busy || approval.delivery === 'intent' || approval.delivery === 'delivering'
  const chip = sending ? null : approvalChip(approval)
  const retrying = approval.actionable && approval.delivery === 'failed'
  const waits = approval.actionable && (sending || retrying || chip === null)
  const place = placeLine(approval)
  const { list } = approval
  const box = boxWords(approval)
  const reasons = box
    ? boxReasons(approval)
    : list
      ? otherReasons(approvalReasons(approval))
      : approvalReasons(approval)
  const grant = jobGrant(approval)
  const until = waits && !list ? waitsUntil(approval) : null
  // All of them are ticked: the person takes away what shouldn't be done, and the button says how many are left.
  const [out, setOut] = useState<ReadonlySet<number>>(() => {
    const kept = unsentTicks.get(approval.id)
    return new Set(kept ? list?.calls.flatMap(({ n }) => (kept.includes(n) ? [] : [n])) : [])
  })
  // One whose call has ended meanwhile isn't asked about any more.
  const ticked = new Set(
    list?.calls.flatMap(({ n, state }) => (out.has(n) || state !== 'waiting' ? [] : [n])),
  )
  const ownAnswers = list !== undefined && (needsItsCard(approval) || list.next !== null)
  const forAgent =
    waits && !ownAnswers && approval.choices.includes('once') && canApprove(approval)
      ? approval.forAgent
      : undefined
  const phone = isPhone(navigator.userAgent)
  const [always, setAlways] = useState(() => refusedAlways.has(approval.id))
  const opener = useRef<HTMLButtonElement>(null)
  const back = useRef(false)
  useLayoutEffect(() => {
    if (!always && back.current) opener.current?.focus()
    back.current = always
  }, [always])
  const answer = (choice: ApprovalChoice) => ({
    type: 'button' as const,
    'data-protected': 'any',
    disabled: sending,
    onClick: () =>
      void (list && choice !== 'deny' ? decide(choice, shownCalls(approval)) : decide(choice)),
  })
  return (
    <>
      {head ?? (
        <span className="score-approval-head">
          <b>{agentName}</b> {waits ? 'needs you' : 'asked you'} · {approvalKind(approval)}
        </span>
      )}
      {list && (
        <ListedCalls
          list={list}
          ticked={waits && list.calls.length > 1 ? ticked : null}
          disabled={sending}
          onTick={(n, on) => {
            const next = new Set(out)
            if (on) next.delete(n)
            else next.add(n)
            setOut(next)
          }}
        />
      )}
      {!list && approval.command !== '' && (
        <WholeCall command={approval.command} opens={approval.program !== undefined} />
      )}
      {box && <BoxWords {...{ box, approval, agentName }} />}
      {(box ? boxFacts(approval) : programFacts(approval)).map((fact) => (
        <p key={fact} className="score-approval-fact" data-protected="any">
          {fact}
        </p>
      ))}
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
      {list && (
        <p className="score-approval-fact" data-protected="any">
          {listFacts(list, waits && approval.expiresAt ? clock(approval.expiresAt) : null)}
        </p>
      )}
      {((!list && !box) || !place) && (
        <p className="score-approval-place" data-protected="any" data-unknown={!place || undefined}>
          {place ?? UNKNOWN_PLACE}
        </p>
      )}
      {until && (
        <p className="score-approval-until" data-protected="any">
          {until}
        </p>
      )}
      {waits && list && ownAnswers && (
        <ListAnswers {...{ approval, list, ticked, sending, decide }} />
      )}
      {forAgent && always && (
        <AlwaysForAgent
          given={forAgent}
          {...{ sending, decide }}
          onBack={() => {
            refusedAlways.delete(approval.id)
            setAlways(false)
          }}
        />
      )}
      {waits && !ownAnswers && !(forAgent && always) && (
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
          {forAgent && !phone && (
            <button
              ref={opener}
              type="button"
              className="btn ghost"
              data-protected="any"
              disabled={sending}
              onClick={() => setAlways(true)}
            >
              Always for this agent…
            </button>
          )}
        </div>
      )}
      {forAgent && phone && (
        <p className="score-approval-grant" data-protected="any">
          “Always” can be added on a computer.
        </p>
      )}
      {waits && grant && !ownAnswers && (
        <p className="score-approval-grant" data-protected="any" id={grantId}>
          Always for this job covers: {grant}
        </p>
      )}
      {!waits && !sending && chip === null && (
        <p className="score-approval-note">This can’t be answered right now.</p>
      )}
      {(sending || chip) && (
        <span className="score-approval-outcome" role="status">
          {sending ? 'Sending…' : (boxEnd(approval, agentName) ?? <ResolvedChip chip={chip!} />)}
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
