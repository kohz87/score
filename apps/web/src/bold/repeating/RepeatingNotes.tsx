// Tasks › Repeating (TR.2): the notes that ask the person to decide something, so each is a protected surface:
// the move note (mock-up 28-tasks-edit), what a moved job loses, "still has it" after a move that couldn't remove the old job, and Delete.

/** A job of Score's moves as it is; of one in Hermes, Score makes a copy that is off, and the old one stays. */
export function MoveNote({ from, to, own }: { from: string; to: string; own: boolean }) {
  return (
    <div className="bold-rj-note" role="alert" data-protected="block">
      <b>Moving it to {to}?</b>
      {own ? (
        <span>
          It goes on under {to} on the same schedule. What {from} did for it stays in the chats.
        </span>
      ) : (
        <span>
          Score makes its own copy for {to}, turned off. {from}’s job stays in Hermes until you
          remove it, so nothing runs twice.
        </span>
      )}
    </div>
  )
}

/** What of a Hermes job doesn't come along: said before anything is made. */
export function ChangesNote({
  why,
  busy,
  onAccept,
}: {
  why: string
  busy: boolean
  onAccept: () => void
}) {
  return (
    <div className="bold-rj-note" role="alert" data-protected="block">
      <b>Not all of it comes along</b>
      <span>{why}</span>
      <button type="button" disabled={busy} onClick={onAccept}>
        Move it like this
      </button>
    </div>
  )
}

export function LeftBehindNote({
  agent,
  busy,
  onRemove,
}: {
  agent: string
  busy: boolean
  onRemove: () => void
}) {
  return (
    <div className="bold-rj-note" role="alert" data-protected="block">
      <span>
        {agent} still has the old one in Hermes. The copy is off: remove the old one, then turn the
        copy on.
      </span>
      <button type="button" disabled={busy} onClick={onRemove}>
        Remove
      </button>
    </div>
  )
}

export function DeleteConfirm({
  title,
  agent,
  busy,
  onKeep,
  onDelete,
}: {
  title: string
  agent: string
  busy: boolean
  onKeep: () => void
  onDelete: () => void
}) {
  return (
    <div className="bold-rj-note" role="alert" data-protected="block">
      <b>Delete “{title}”?</b>
      <span>
        It stops repeating and is removed from {agent}. Its past runs stay in {agent}’s history.
      </span>
      <span className="bold-rj-note-actions">
        <button type="button" disabled={busy} onClick={onDelete}>
          Delete it
        </button>
        <button type="button" onClick={onKeep}>
          Keep it
        </button>
      </span>
    </div>
  )
}
