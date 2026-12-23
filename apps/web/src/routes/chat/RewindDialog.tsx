import type { AgentSummary, RewindMode, RewindSkipReason } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState } from 'react'
import { ApiError } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'
import { useRevokeShare, useRoomShares } from '../../data/shares.ts'
import { neverRewinds } from '../../bold/direct-only.ts'
import { fetchRewindPlan, postRewind, REASON_TEXT } from './rewind.ts'

type Failure = { agentId: string; reason: RewindSkipReason }[]

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`
}

/**
 * Confirmation before an edit or a delete of your own message (PLAN 5.33): says what is hidden, which agents are
 * rewound by how many turns, what is not rewound, and offers "Hide in Score only" when an agent cannot be rewound.
 * A delete asks in a dialog; an edit asks at the message, where its text box is (RT.U1-19).
 */
export function RewindDialog({
  roomId,
  messageId,
  mode,
  agents,
  onDone,
  onClose,
}: {
  roomId: string
  messageId: string
  mode: RewindMode
  agents: AgentSummary[]
  onDone: () => void
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const inline = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const plan = useQuery({
    queryKey: ['chat', 'rewind-plan', roomId, messageId],
    queryFn: () => fetchRewindPlan(roomId, messageId),
    gcTime: 0,
    staleTime: 0,
    retry: false,
  })
  // Hiding a message does not touch a share link: its frozen copy keeps showing it until the link is revoked.
  const roomShares = useRoomShares(roomId)
  const revoke = useRevokeShare()
  const liveShares = roomShares.data?.filter((share) => share.status === 'active') ?? []
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [failed, setFailed] = useState<Failure | null>(null)
  const keys = useRef({ rewind: newId(), scoreOnly: newId() })
  useEffect(() => {
    dialog.current?.showModal?.()
    inline.current?.focus({ preventScroll: true })
  }, [])
  const name = (id: string) => agents.find((agent) => agent.id === id)?.name ?? id

  async function confirm(scoreOnly: boolean) {
    setBusy(true)
    setError(null)
    try {
      await postRewind(
        roomId,
        messageId,
        mode,
        scoreOnly,
        scoreOnly ? keys.current.scoreOnly : keys.current.rewind,
      )
      onDone()
    } catch (caught) {
      setBusy(false)
      if (caught instanceof ApiError && caught.code === 'rewind_incomplete') {
        const details = caught.details as { skipped?: Failure } | undefined
        setFailed(details?.skipped ?? [])
        // A new attempt (after the failure) is a new request.
        keys.current.rewind = newId()
      } else
        setError(
          caught instanceof ApiError && caught.status === 409
            ? caught.message
            : 'Couldn’t do that. Try again.',
        )
    }
  }

  const data = plan.data
  const cannot =
    failed ??
    data?.agents.flatMap((a) => (a.cannot ? [{ agentId: a.agentId, reason: a.cannot }] : []))
  const rewinds = data?.agents.filter((agent) => agent.turns > 0 && !agent.cannot) ?? []
  // Everyone here is on an engine that can't rewind at all: hiding is all there is, so nothing else is drawn.
  const onlyHide =
    data !== undefined &&
    data.agents.length > 0 &&
    data.agents.every(({ agentId }) =>
      neverRewinds(agents.find((agent) => agent.id === agentId) ?? {}),
    )
  const title = mode === 'edit' ? 'Edit and send again?' : 'Delete this message?'
  const question = (
    <>
      <h2 id={titleId}>{title}</h2>
      {plan.isPending && <p role="status">Checking what this changes…</p>}
      {plan.isError && (
        <p role="alert">Couldn’t check what this changes. Close this and try again.</p>
      )}
      {data && (
        <>
          <ul className="chat-rewind-list">
            <li>
              {plural(data.hiddenCount, 'message', 'messages')} (this one and everything after it)
              will be hidden as the previous version. You can still look at it.
            </li>
            {rewinds.length > 0 && (
              <li>
                Agents rewound:{' '}
                {rewinds
                  .map(
                    (agent) =>
                      `${name(agent.agentId)} −${plural(agent.turns, 'exchange', 'exchanges')}`,
                  )
                  .join(', ')}
                .
              </li>
            )}
            {onlyHide && (
              <li>
                {data.agents.map((agent) => name(agent.agentId)).join(', ')} will still remember it:
                hiding is in Score only.
              </li>
            )}
            {!onlyHide && rewinds.length === 0 && !cannot?.length && (
              <li>No agent has an exchange to rewind from here.</li>
            )}
            {liveShares.length > 0 && (
              <li>
                {plural(liveShares.length, 'share link', 'share links')} of this room will still
                show this message.{' '}
                <button
                  type="button"
                  disabled={revoke.isPending || busy}
                  onClick={() => liveShares.forEach((share) => revoke.mutate(share.id))}
                >
                  Revoke {liveShares.length === 1 ? 'it' : 'them'}
                </button>
              </li>
            )}
            <li>Long-term memory (MEMORY.md, skills, Knowledge notes) isn’t rewound.</li>
          </ul>
          {data.blocked && (
            <p className="chat-rewind-warning" role="alert">
              {data.blocked}.
            </p>
          )}
          {!onlyHide && cannot && cannot.length > 0 && (
            <div className="chat-rewind-warning" role="alert">
              <p>{failed ? 'Nothing was hidden. ' : ''}These agents can’t be rewound:</p>
              <ul>
                {cannot.map((item) => (
                  <li key={item.agentId}>
                    {name(item.agentId)}: {REASON_TEXT[item.reason]}
                  </li>
                ))}
              </ul>
              <p>You can hide it in Score only; those agents will still remember it.</p>
            </div>
          )}
        </>
      )}
      {error && (
        <p className="chat-rewind-warning" role="alert">
          {error}
        </p>
      )}
      <div className="chat-rewind-actions">
        <button type="button" onClick={onClose} disabled={busy}>
          {mode === 'edit' ? 'Keep editing' : 'Cancel'}
        </button>
        {!onlyHide && cannot && cannot.length > 0 && (
          <button type="button" disabled={busy || !data} onClick={() => void confirm(true)}>
            Hide in Score only
          </button>
        )}
        <button
          type="button"
          className="chat-rewind-primary"
          disabled={
            busy || !data || Boolean(data.blocked) || (!onlyHide && Boolean(cannot?.length))
          }
          onClick={() => void confirm(onlyHide)}
        >
          {busy
            ? 'Working…'
            : onlyHide
              ? mode === 'edit'
                ? 'Hide in Score and edit'
                : 'Hide in Score'
              : mode === 'edit'
                ? 'Rewind and edit'
                : 'Rewind and delete'}
        </button>
      </div>
    </>
  )
  if (mode === 'edit')
    return (
      <div
        ref={inline}
        className="chat-rewind-inline"
        role="alertdialog"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          event.stopPropagation()
          if (!busy) onClose()
        }}
      >
        {question}
      </div>
    )
  return (
    <dialog
      ref={dialog}
      open={typeof HTMLDialogElement.prototype.showModal !== 'function'}
      className="chat-rewind-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onClose()
      }}
    >
      {question}
    </dialog>
  )
}
