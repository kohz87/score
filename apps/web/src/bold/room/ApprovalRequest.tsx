import type { AgentSummary, Approval, ApprovalChoice, Job } from '@score/contract'
import { useEffect, useId, useRef, useState, type MouseEvent } from 'react'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { whereToAnswer } from '../../routes/chat/ApprovalCard.tsx'
import type { ListPress } from '../../routes/chat/approval-list-model.ts'
import { ScoreApprovalParts } from '../../routes/chat/ApprovalPlace.tsx'
import {
  approvalKind,
  isLongCall,
  isScoreApproval,
} from '../../routes/chat/score-approval-model.ts'
import { agentDisplayName, agentNameColor } from '../bold-agents.ts'
import { RequestTask } from './RequestTask.tsx'

/** What the card of one waiting request holds, whole: who asks, the command, and the answers the server offers. */
export function ApprovalRequest({
  approval: current,
  job,
  agents,
  error,
  onAnswer,
}: {
  approval: Approval
  job: Job | undefined
  agents: AgentSummary[]
  /** Why the last answer didn't arrive. */
  error: string | null
  onAnswer: (choice: ApprovalChoice, event?: { detail: number }, list?: ListPress) => void
}) {
  const [more, setMore] = useState(false)
  const moreButton = useRef<HTMLButtonElement>(null)
  const menuId = useId()
  const agent = agents.find((item) => item.id === current.agentId)
  const retrying = current.actionable && current.delivery === 'failed'
  const { choices } = current
  const presses = useRef(0)

  useEffect(() => {
    if (!more) return
    function onPointerDown(event: PointerEvent) {
      if (!moreButton.current?.parentElement?.contains(event.target as Node)) setMore(false)
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      event.stopPropagation()
      setMore(false)
      requestAnimationFrame(() => moreButton.current?.focus())
    }
    document.addEventListener('pointerdown', onPointerDown)
    // This menu can sit inside the phone's side sheet; the menu is the top layer, so it owns the first Escape.
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [more])

  const decide = (choice: ApprovalChoice) => (event: MouseEvent) => {
    setMore(false)
    onAnswer(choice, event)
  }

  if (isScoreApproval(current)) {
    const name = agent ? agentDisplayName(agent) : current.agentId
    return (
      <div
        className="bold-approval-body bold-approval-body--score"
        onClickCapture={(event) => {
          presses.current = event.detail
        }}
      >
        <ScoreApprovalParts
          approval={current}
          agentName={name}
          busy={false}
          error={error}
          decide={(choice, list) => onAnswer(choice, { detail: presses.current }, list)}
          head={
            <div className="bold-request-head">
              {agent && <AgentGlyph agent={agent} size="xs" decorative mood="needs" />}
              <b>{name} needs you</b>
              <span>· {approvalKind(current)}</span>
              <RequestTask approval={current} job={job} />
            </div>
          }
        />
      </div>
    )
  }

  return (
    <div className="bold-approval-body">
      <div className="bold-request-head">
        {current.subagentId ? (
          <>
            {agent && <AgentGlyph agent={agent} size="xs" decorative mood="needs" />}
            <b>
              A subagent of {agent ? agentDisplayName(agent) : current.agentId} wants to run this
            </b>
          </>
        ) : (
          <>
            {agent && <AgentGlyph agent={agent} size="xs" decorative mood="needs" />}
            <b style={agent ? { color: agentNameColor(agent) } : undefined}>
              {agent ? agentDisplayName(agent) : current.agentId} needs you
            </b>
            <span>· {current.title}</span>
          </>
        )}
        <RequestTask approval={current} job={job} />
      </div>
      {current.command && (
        <code
          className="bold-request-command"
          {...(isLongCall(current.command)
            ? { tabIndex: 0, role: 'group', 'aria-label': 'The whole command' }
            : {})}
        >
          {current.command}
        </code>
      )}
      {!current.actionable && whereToAnswer(current)}
      {retrying && (
        <span className="bold-request-failed">Couldn’t deliver your answer. Try again.</span>
      )}
      {current.actionable && (
        <span className="row wrap bold-approval-actions" data-request-answers>
          {choices.includes('once') && (
            <button type="button" className="btn sm" onClick={decide('once')}>
              {retrying ? 'Retry' : 'Allow'}
            </button>
          )}
          {choices.includes('deny') && (
            <button type="button" className="btn sm ghost" onClick={decide('deny')}>
              Don’t allow
            </button>
          )}
          {(choices.includes('session') || choices.includes('always')) && (
            <span className="bold-approval-more">
              <button
                ref={moreButton}
                type="button"
                className="btn sm ghost"
                aria-expanded={more}
                aria-controls={menuId}
                onClick={() => setMore(!more)}
              >
                More
              </button>
              {more && (
                <div
                  className="bold-approval-menu"
                  id={menuId}
                  role="group"
                  aria-label="More approval choices"
                >
                  {choices.includes('session') && (
                    <button type="button" onClick={decide('session')}>
                      Approve for this session
                    </button>
                  )}
                  {choices.includes('always') && (
                    <button type="button" onClick={decide('always')}>
                      Always allow for {agent ? agentDisplayName(agent) : current.agentId}
                    </button>
                  )}
                </div>
              )}
            </span>
          )}
        </span>
      )}
      {error && (
        <span className="bold-request-error" role="alert">
          {error}
        </span>
      )}
    </div>
  )
}
