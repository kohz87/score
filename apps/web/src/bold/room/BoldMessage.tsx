import type { AgentSummary, Message, RoomVersion } from '@score/contract'
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { apiFetch, ApiError } from '../../data/api.ts'
import { copyText } from '../../data/clipboard.ts'
import { newId } from '../../data/ids.ts'
import { MessageItem } from '../../routes/chat/MessageItem.tsx'
import { requestDelete } from '../../routes/chat/message-deletion.ts'
import { RewindDialog } from '../../routes/chat/RewindDialog.tsx'
import {
  BranchView,
  DeletedBlock,
  MessageVersionControl,
  type VersionView,
} from '../../routes/chat/versions.tsx'
import { saveCandidates, SaveToKnowledge } from '../../routes/knowledge/SaveToKnowledge.tsx'
import { ComposerNotice } from '../../routes/chat/ComposerNotice.tsx'
import { focusTaken, useEditSaid, useIsEditing, useWantsFocus } from '../message-edit/edit-store.ts'
import { useEditButton } from '../message-edit/use-edit-button.tsx'
import { ChangeCard } from '../code/ChangeCard.tsx'
import { ReplyGroup, type ReplyGroupParts } from './ReplyGroup.tsx'
import { ReplyRemedy } from './ReplyRemedy.tsx'
import { clearPickedVersion, groupKey, groupReplies, isFailedReply } from './reply-versions.ts'
import { atOrAfter, authorName, isCardPointer, messageText, retryableIds } from './message-model.ts'

// One message with the prototype's action row (Edit, Copy, Save, Retry, Pin, Delete) and its versions. The team room,
// the one-to-one chat and the job thread all draw their messages with it, so a message does the same everywhere.
export { atOrAfter, authorName, messageText, retryableIds }

export type BranchSelection = NonNullable<VersionView>

/**
 * Lays messages out oldest to newest with the deleted-message markers (when shown) between them. A viewed branch
 * replaces its anchor and everything after it.
 */
export function buildMessageNodes({
  items,
  versions,
  agents,
  showDeleted,
  branch,
  onBranchSelect,
  onlyJobId,
  renderMessage,
  notes,
  usedMarkers,
}: {
  items: Message[]
  versions: RoomVersion[]
  agents: AgentSummary[]
  showDeleted: boolean
  branch: BranchSelection | null
  onBranchSelect: (messageId: string, version: BranchSelection['version'] | null) => void
  onlyJobId?: string | undefined
  /** `group` is set when the message is the shown version of a group of replies (Try another / Retry). */
  renderMessage: (message: Message, group?: ReplyGroupParts) => ReactNode
  /**
   * Muted lines placed where they happened (an ended agent question). `used` is shared by the runs of one stream so a
   * line shows once; `tail` says whether the lines after the last message go here (the stream's final run).
   */
  notes?: { items: { id: string; at: string; node: ReactNode }[]; used: Set<string>; tail: boolean }
  /** Shared by the runs of one stream (topics) so a deleted-messages block shows once, not once per run. */
  usedMarkers?: Set<string>
}): { nodes: ReactNode[]; branched: boolean } {
  const anchor = branch ? items.find((message) => message.id === branch.messageId) : undefined
  const effective = anchor ? branch : null
  const nodes: ReactNode[] = []
  const markers = showDeleted
    ? versions
        .filter((version) => version.mode === 'delete' && !usedMarkers?.has(version.id))
        .sort((a, b) => a.anchorCreatedAt.localeCompare(b.anchorCreatedAt))
    : []
  let marker = 0
  const flushNotes = (until: string | null) => {
    if (!notes) return
    for (const note of notes.items) {
      if (notes.used.has(note.id)) continue
      if (until === null ? !notes.tail : note.at > until) continue
      notes.used.add(note.id)
      nodes.push(<Fragment key={`note-${note.id}`}>{note.node}</Fragment>)
    }
  }
  const flush = (until: string | null) => {
    flushNotes(until)
    while (markers[marker] && (until === null || markers[marker]!.anchorCreatedAt <= until)) {
      const version = markers[marker++]!
      usedMarkers?.add(version.id)
      nodes.push(
        <DeletedBlock
          key={`deleted-${version.id}`}
          version={version}
          versions={versions}
          agents={agents}
          onlyJobId={onlyJobId}
        />,
      )
    }
  }
  const groups = groupReplies(items)
  for (const message of items) {
    if (groups.folded.has(message.id)) continue
    if (effective && anchor && atOrAfter(message, anchor)) {
      if (message.id === anchor.id)
        nodes.push(
          <BranchView
            key={`branch-${anchor.id}`}
            messageId={anchor.id}
            version={effective.version}
            versions={versions}
            agents={agents}
            onSelect={(version) => onBranchSelect(anchor.id, version)}
          />,
        )
      break
    }
    flush(message.createdAt)
    const group = groups.byHead.get(message.id)
    nodes.push(
      group ? (
        <ReplyGroup
          key={`group-${message.id}`}
          group={group}
          agentName={authorName(message, agents)}
          render={renderMessage}
        />
      ) : (
        renderMessage(message)
      ),
    )
  }
  // A run that is not the stream's last leaves later markers and notes to the runs after it.
  if (!notes || notes.tail) flush(null)
  return { nodes, branched: effective !== null }
}

export function BoldMessage({
  message,
  agents,
  versions,
  onView,
  pinned,
  pinBusy,
  onTogglePin,
  approvalPointerIds,
  className,
  bold = true,
  canRetry = false,
  replyGroup,
  editor,
  extraActions,
  from,
  readOnly = false,
  children,
}: {
  message: Message
  agents: AgentSummary[]
  versions: RoomVersion[]
  onView: (version: RoomVersion) => void
  pinned: boolean
  pinBusy: boolean
  onTogglePin: () => void
  approvalPointerIds?: ReadonlySet<string>
  /** The place's own wrapper class (`bold-dm-message`, `bold-thread-message`) beside `bold-message`. */
  className?: string
  /** False where the classic card styling is kept (the job thread). */
  bold?: boolean
  /** Whether the message answers the person's own message (see `retryableIds`): only then is Retry offered. */
  canRetry?: boolean
  /** Set when this is the shown version of a group of replies: its pager and memory note go under the bubble. */
  replyGroup?: ReplyGroupParts | undefined
  /** The person's own message as a text box, drawn in its place while it is edited. */
  editor?: ReactNode
  /** Extra buttons at the end of the action row (a one-to-one's Share to the team room). */
  extraActions?: ReactNode
  /** The app that wrote it, for the call of a trigger: not the person's own words, so theirs to neither claim nor edit. */
  from?: string | undefined
  /** The chat of an agent that left: only Copy and Save to Library stay. */
  readOnly?: boolean
  /** Extra rows that belong to the message (the one-to-one's share menu). */
  children?: ReactNode
}) {
  const [copied, setCopied] = useState(false)
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [retry, setRetry] = useState<'idle' | 'busy' | 'queued'>('idle')
  const [retryError, setRetryError] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const retryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // One BoldMessage shows every version of a reply group (2.4.0, so the pager keeps focus): a switch to another
  // version starts its actions fresh, so no confirm, label or error carries over to the other message.
  const [shownId, setShownId] = useState(message.id)
  if (shownId !== message.id) {
    setShownId(message.id)
    setCopied(false)
    setSaving(false)
    setConfirmDelete(false)
    setRetry('idle')
    setRetryError(null)
  }
  useEffect(
    () => () => {
      clearTimeout(timer.current)
      clearTimeout(retryTimer.current)
    },
    [],
  )
  const imported = message.id.startsWith('import:')
  const mine = message.author.kind === 'you' && from === undefined
  const author = from ?? authorName(message, agents)
  const text = messageText(message)
  const finished = !message.streaming && !message.id.startsWith('pending-')
  const goal = message.parts.some((part) => part.kind === 'goal')
  const canSave = saveCandidates(message, author).length > 0
  async function copy() {
    if (!(await copyText(text))) return
    setCopied(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), 2000)
  }

  const editing = useIsEditing(message.id) && Boolean(editor)
  const edit = useEditButton(message, `Edit message from ${author}`)
  const said = useEditSaid(message.id)
  const root = useRef<HTMLDivElement>(null)
  const wantsFocus = useWantsFocus(message.id, 'button')
  useEffect(() => {
    if (!wantsFocus || editing) return
    // With a mouse the row of actions is drawn only while the message has the focus: first the message, then its button.
    root.current?.focus({ preventScroll: true })
    root.current?.querySelector<HTMLElement>('[data-edit-button]')?.focus({ preventScroll: true })
    focusTaken()
  }, [wantsFocus, editing])

  const failed = isFailedReply(message)
  // Only a pointer to a card: no words to draw. The block keeps its place for `?message=`, and its children hold the
  // slot the card is drawn into.
  if (isCardPointer(message, approvalPointerIds))
    return (
      <div className="bold-message bold-message--pointer" data-message-id={message.id}>
        {children}
      </div>
    )

  async function retryReply(another: boolean) {
    setRetry('busy')
    setRetryError(null)
    try {
      await apiFetch(
        `rooms/${encodeURIComponent(message.roomId)}/messages/${encodeURIComponent(message.id)}/retry`,
        {
          method: 'POST',
          headers: { 'Idempotency-Key': newId() },
          body: JSON.stringify(another ? { another: true } : {}),
        },
      )
      // The new version should be what the person sees next, not an older pick.
      clearPickedVersion(groupKey(message))
      setRetry('queued')
      clearTimeout(retryTimer.current)
      retryTimer.current = setTimeout(() => setRetry('idle'), 2000)
    } catch (failure) {
      setRetry('idle')
      setRetryError(
        failure instanceof ApiError && failure.code === 'not_in_room'
          ? failure.message
          : failure instanceof ApiError && failure.status === 409
            ? another
              ? 'This reply can’t be tried again right now.'
              : 'This reply can’t be retried right now.'
            : another
              ? 'Couldn’t ask for another reply. Try again.'
              : 'Couldn’t retry. Try again.',
      )
    }
  }

  return (
    <div
      ref={root}
      className={`bold-message${className ? ` ${className}` : ''}`}
      data-message-id={message.id}
      tabIndex={0}
    >
      <MessageItem
        message={message}
        agents={agents}
        bold={bold}
        locked={readOnly}
        from={from}
        approvalPointerIds={approvalPointerIds}
        editor={editing ? editor : undefined}
        versionControl={
          <MessageVersionControl messageId={message.id} versions={versions} onSelect={onView} />
        }
      />
      <ChangeCard key={`changes-${message.id}`} message={message} readOnly={readOnly} />
      {replyGroup && (
        <div className="bold-reply-versions">
          {replyGroup.pager}
          {replyGroup.note}
        </div>
      )}
      {finished && !editing && !edit.question && (
        <div className="bold-acts" role="group" aria-label={`Actions for message from ${author}`}>
          {mine && !goal && !imported && !readOnly && !message.editedBy && edit.button}
          {text && (
            <button
              type="button"
              className="bold-act"
              aria-label={`Copy message from ${author}`}
              onClick={() => void copy()}
            >
              {copied ? 'Copied' : 'Copy'}
            </button>
          )}
          {canSave && (
            <button
              type="button"
              className="bold-act"
              aria-label={`Save message from ${author} to Library`}
              onClick={() => setSaving(true)}
            >
              Save to Library
            </button>
          )}
          {!mine && !imported && !readOnly && canRetry && (
            <button
              type="button"
              className="bold-act"
              aria-label={`${failed ? 'Retry reply' : 'Try another reply'} from ${author}`}
              disabled={retry !== 'idle' || (!failed && replyGroup?.writing === true)}
              onClick={() => void retryReply(!failed)}
            >
              {retry === 'idle' ? (failed ? 'Retry reply' : 'Try another') : 'Asking'}
            </button>
          )}
          {failed && !readOnly && <ReplyRemedy message={message} />}
          {!imported && !readOnly && (
            <button
              type="button"
              className="bold-act"
              aria-label={`${pinned ? 'Unpin' : 'Pin'} message from ${author}`}
              aria-pressed={pinned}
              disabled={pinBusy}
              onClick={onTogglePin}
            >
              {pinned ? 'Unpin' : 'Pin'}
            </button>
          )}
          {!imported && !readOnly && (
            <button
              type="button"
              className="bold-act"
              aria-label={`Delete message from ${author}`}
              onClick={() => {
                if (mine) setConfirmDelete(true)
                else requestDelete(message.roomId, message.id)
              }}
            >
              Delete
            </button>
          )}
          {extraActions}
        </div>
      )}
      {!editing && edit.question}
      <ComposerNotice notice={said} pending={false} />
      {saving &&
        // Drawn at the shell, not inside the scrolling conversation, so nothing there can clip or cover the dialog.
        createPortal(
          <SaveToKnowledge
            message={message}
            authorName={author}
            onClose={() => setSaving(false)}
          />,
          document.querySelector('[data-ui="bold"]') ?? document.body,
        )}
      {confirmDelete && (
        <RewindDialog
          roomId={message.roomId}
          messageId={message.id}
          mode="delete"
          agents={agents}
          onDone={() => setConfirmDelete(false)}
          onClose={() => setConfirmDelete(false)}
        />
      )}
      {copied && (
        <span className="small muted" role="status">
          Copied
        </span>
      )}
      {retryError && (
        <span className="bold-act-error" role="alert">
          {retryError}
        </span>
      )}
      {children}
    </div>
  )
}
