import type { AgentSummary, Approval, ApprovalChoice } from '@score/contract'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { agentDisplayName } from '../bold-agents.ts'
import { requestPlace } from './press-guard.ts'
import { rowShowsAll, shortCommand } from './approval-queue.ts'

const cardOf = (list: Element | null) => list?.closest<HTMLElement>('.bold-approval')

/** The focus goes to the card, which comes into view if a long list pushed it out. */
function toCard(card: HTMLElement | null | undefined) {
  card?.scrollIntoView?.({ block: 'nearest' })
  card?.focus({ preventScroll: true })
}

/**
 * The requests behind the card, one row each. Don't allow always answers here. Allow does only where the row shows all of
 * what the card would; otherwise "Allow…" brings the request up as the card first.
 */
export function ApprovalRows({
  requests,
  agents,
  errorOf,
  onOpen,
  onAnswer,
}: {
  requests: readonly Approval[]
  agents: AgentSummary[]
  errorOf: (id: string) => string | null
  /** Brings a request up as the whole card. */
  onOpen: (id: string) => void
  onAnswer: (approval: Approval, choice: ApprovalChoice) => void
}) {
  const list = useRef<HTMLUListElement>(null)
  const pressed = useRef<number | null>(null)
  // An answered row takes the focus with it: the row in its place gets it, or the card when it was brought up there.
  useLayoutEffect(() => {
    const index = pressed.current
    pressed.current = null
    if (index === null || document.activeElement !== document.body) return
    const rows = list.current?.querySelectorAll<HTMLElement>('li') ?? []
    rows[Math.min(index, rows.length - 1)]?.focus({ preventScroll: true })
  }, [requests])
  // The last row went, and the list with it.
  useEffect(() => {
    const card = cardOf(list.current)
    return () => {
      if (document.activeElement === document.body) toCard(card)
    }
  }, [])

  return (
    <ul
      className="bold-queue-list"
      aria-label="Other requests"
      data-protected="flex"
      ref={list}
      onClickCapture={({ target }) => {
        const row = target instanceof Element ? target.closest('li') : null
        pressed.current = row && [...(list.current?.children ?? [])].indexOf(row)
      }}
    >
      {requests.map((approval) => {
        const agent = agents.find((item) => item.id === approval.agentId)
        const name = agent ? agentDisplayName(agent) : approval.agentId
        const short = shortCommand(approval)
        const whole = rowShowsAll(approval)
        const can = (choice: ApprovalChoice) =>
          approval.actionable && approval.choices.includes(choice)
        const error =
          errorOf(approval.id) ??
          (approval.delivery === 'failed' ? 'Couldn’t deliver your answer. Try again.' : null)
        const answer = (choice: ApprovalChoice) => () => onAnswer(approval, choice)
        return (
          <li
            key={approval.id}
            ref={requestPlace(`approval:${approval.id}`)}
            tabIndex={-1}
            data-request={approval.id}
          >
            <span className="bold-queue-who">
              {agent && <AgentGlyph agent={agent} size="xs" decorative />}
              <b>{approval.subagentId ? `A subagent of ${name}` : name}</b>
              {whole && <span>· {approval.title}</span>}
            </span>
            <code className={whole ? 'is-whole' : undefined}>{short}</code>
            <span className="bold-queue-answers">
              {can('once') && whole ? (
                <button
                  type="button"
                  className="btn sm ghost"
                  aria-label={`Allow ${name}: ${short}`}
                  onClick={answer('once')}
                >
                  Allow
                </button>
              ) : (
                <button
                  type="button"
                  className="btn sm ghost"
                  aria-label={`${can('once') ? 'Read and allow' : 'Open'} ${name}: ${short}`}
                  onClick={() => {
                    toCard(cardOf(list.current))
                    onOpen(approval.id)
                  }}
                >
                  {can('once') ? 'Allow…' : 'Open'}
                </button>
              )}
              {can('deny') && (
                <button
                  type="button"
                  className="btn sm ghost"
                  aria-label={`Don’t allow ${name}: ${short}`}
                  onClick={answer('deny')}
                >
                  Don’t allow
                </button>
              )}
            </span>
            {error && (
              <span className="bold-request-error" role="alert">
                {error}
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}
