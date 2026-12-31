import type { AgentSummary } from '@score/contract'
import { useQueryClient, type QueryKey } from '@tanstack/react-query'
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { copyText } from '../../data/clipboard.ts'
import { sendsOnKey } from '../../data/send-key.ts'
import { attachmentKey, attachmentName, isImage, isPicture } from '../../routes/chat/attachments.ts'
import { AttachedPicture } from '../../routes/chat/LargePicture.tsx'
import { ComposerNotice } from '../../routes/chat/ComposerNotice.tsx'
import { RewindDialog } from '../../routes/chat/RewindDialog.tsx'
import { neverRewinds } from '../direct-only.ts'
import { EditQuestion } from './EditQuestion.tsx'
import {
  cancelEdit,
  focusTaken,
  keepEditing,
  takeOff,
  throwAway,
  typeEdit,
  useEdit,
  useWantsFocus,
} from './edit-store.ts'
import { hasStrangers, type MessageEdit } from './edit-model.ts'
import { sendEdit, sendRewound } from './send-edit.ts'
import { useEditInView } from './use-edit-in-view.ts'
import './message-edit.css'

/** Why the message can't be replaced any more. */
export type MessageGone = 'removed' | 'changed' | null

/** What sending does, in one line. */
function effect(edit: MessageEdit, agents: AgentSummary[]): string {
  if (edit.rewound) return 'The old message is hidden already. Sending puts this one in its place.'
  return agents.length > 0 && agents.every(neverRewinds)
    ? 'Replaces this message and hides everything after it.'
    : 'Replaces this message and all after it, and takes the agents back to before it.'
}
const KEPT = ' What you passed on in it stays as it is.'

/** A person's own message as a text box in its place, with what goes with it: its attachments, the buttons, every question. */
export function MessageEditBox({
  messageId,
  agents,
  messagesKey,
  gone,
}: {
  messageId: string
  agents: AgentSummary[]
  messagesKey: QueryKey
  gone: MessageGone
}) {
  const edit = useEdit(messageId)
  const place = { queryClient: useQueryClient(), messagesKey }
  const wantsFocus = useWantsFocus(messageId, 'box')
  const ids = useId()
  const root = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const [copied, setCopied] = useState(false)
  useEditInView(root, field)
  useLayoutEffect(() => {
    if (!wantsFocus || !box.current) return
    box.current.focus({ preventScroll: true })
    const end = box.current.value.length
    box.current.setSelectionRange(end, end)
    focusTaken()
  }, [wantsFocus])
  if (!edit) return null

  const sending = edit.phase !== 'open'
  // Taken back by its own rewind is not gone: that is how a correction starts.
  const lost = !sending && !edit.rewound && edit.rewindKey === null ? gone : null
  const names = edit.message.to.map((id) => agents.find((agent) => agent.id === id)?.name ?? id)
  const ready = !sending && !lost && (edit.text.trim() !== '' || edit.attachments.some(isPicture))
  const send = () => void sendEdit(messageId, place)

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Safari ends a composition with an Enter that only its key code (229) tells apart.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      cancelEdit(messageId)
    } else if (sendsOnKey(event)) {
      event.preventDefault()
      if (ready) send()
    }
  }

  return (
    <div
      ref={root}
      className="bold-edit"
      role="group"
      aria-label="Editing your message"
      data-edit-of={messageId}
    >
      <div
        ref={field}
        className="bold-edit-field"
        // Drawn unseen behind the text, so the box is as tall as its text without being measured.
        data-text={edit.text}
        style={{ minHeight: `min(${edit.height}px, var(--edit-max, 100000px))` }}
      >
        <textarea
          ref={box}
          rows={1}
          value={edit.text}
          readOnly={sending || lost !== null}
          aria-label="Your message"
          aria-describedby={`${ids}-note`}
          onChange={(event) => typeEdit(messageId, event.target.value)}
          onKeyDown={onKeyDown}
        />
      </div>
      {edit.attachments.length > 0 && (
        <ul className="bold-edit-files" aria-label="Attachments of this message">
          {edit.attachments.map((item) => (
            <li key={attachmentKey(item)}>
              {item.kind === 'upload' && isImage(item.contentType) && (
                <AttachedPicture mediaId={item.mediaId} name={attachmentName(item)} />
              )}
              <span>{item.kind === 'workspace' ? item.path : attachmentName(item)}</span>
              <button
                type="button"
                aria-label={`Take off ${attachmentName(item)}`}
                disabled={sending || lost !== null}
                onClick={() => {
                  takeOff(messageId, attachmentKey(item))
                  box.current?.focus({ preventScroll: true })
                }}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <ComposerNotice notice={edit.notice} pending={sending} />
      {edit.ask === 'rewind' && !lost ? (
        <RewindDialog
          roomId={edit.message.roomId}
          messageId={messageId}
          mode="edit"
          agents={agents}
          onClose={() => keepEditing(messageId)}
          onDone={() => void sendRewound(messageId, place)}
        />
      ) : edit.ask === 'discard' ? (
        <EditQuestion
          text={
            edit.rewound
              ? 'The old message is hidden already. Throw this text away too?'
              : 'Throw your changes away?'
          }
          onEscape={() => keepEditing(messageId)}
        >
          <button type="button" className="btn" onClick={() => keepEditing(messageId)}>
            Keep editing
          </button>
          <button type="button" className="btn" onClick={() => throwAway(messageId)}>
            Throw away
          </button>
        </EditQuestion>
      ) : (
        <div className="bold-edit-foot">
          <p
            id={`${ids}-note`}
            className="bold-edit-note"
            role={sending || lost ? 'status' : undefined}
          >
            {sending
              ? 'Sending…'
              : lost
                ? `This message was ${lost === 'removed' ? 'removed' : 'changed somewhere else'}. Your text is still here to copy.`
                : `${names.length ? `To ${names.join(', ')}. ` : ''}${effect(edit, agents)}${hasStrangers(edit.message) ? KEPT : ''}`}
          </p>
          <div className="bold-edit-buttons">
            {lost ? (
              <button
                type="button"
                className="btn primary"
                onClick={() => void copyText(edit.text).then(setCopied)}
              >
                {copied ? 'Copied' : 'Copy text'}
              </button>
            ) : (
              <button type="button" className="btn primary" disabled={!ready} onClick={send}>
                Save and send
              </button>
            )}
            <button
              type="button"
              className="btn"
              // A rewind on its way can't be called back; the post after it can still be left.
              disabled={edit.phase === 'rewinding'}
              onClick={() => cancelEdit(messageId)}
            >
              {lost ? 'Close' : 'Cancel'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
