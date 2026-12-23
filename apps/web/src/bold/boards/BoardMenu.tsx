import { BoardNameSchema, type BoardSummary } from '@score/contract'
import { useId, useState } from 'react'
import { ApiError } from '../../data/api.ts'
import { focusBack, MoveFrame } from '../move-from-hermes/MoveFrame.tsx'
import { useBoardWrites } from './boards-queries.ts'

const SELECT = 'board-select'
/** No board has such an id: the server's are UUIDs. */
const ACTS = { new: ':new', rename: ':rename', delete: ':delete' } as const
type Act = keyof typeof ACTS

/** The select of boards; its last entries make, rename and delete one. */
export function BoardMenu({
  boards,
  board,
  onOpen,
  onDeleted,
}: {
  /** Undefined while they aren't read. */
  boards: readonly BoardSummary[] | undefined
  /** The open one; undefined when there is none, or when it isn't in the list. */
  board: BoardSummary | undefined
  onOpen: (id: string) => void
  onDeleted: () => void
}) {
  const [act, setAct] = useState<Act | null>(null)
  const close = () => {
    setAct(null)
    focusBack(SELECT)
  }
  return (
    <>
      <select
        id={SELECT}
        className="board-select"
        aria-label="Board"
        value={board?.id ?? ''}
        onChange={({ target: { value } }) => {
          const chosen = (Object.keys(ACTS) as Act[]).find((one) => ACTS[one] === value)
          if (chosen) setAct(chosen)
          else if (value) onOpen(value)
        }}
      >
        {!board && (
          <option value="">{boards?.length === 0 ? 'No boards yet' : 'Choose a board'}</option>
        )}
        {boards?.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
        <hr />
        <option value={ACTS.new}>New board…</option>
        <option value={ACTS.rename} disabled={!board}>
          Rename…
        </option>
        <option value={ACTS.delete} disabled={!board}>
          Delete…
        </option>
      </select>
      {act === 'new' && <NameDialog onDone={onOpen} onClose={close} />}
      {act === 'rename' && board && <NameDialog board={board} onClose={close} />}
      {act === 'delete' && board && (
        <DeleteDialog board={board} onDone={onDeleted} onClose={close} />
      )}
    </>
  )
}

/** The server's own sentence when it refuses, for instance at 100 boards. */
const problemOf = (error: unknown, otherwise: string) =>
  error instanceof ApiError && error.status >= 400 && error.status < 500 ? error.message : otherwise

/** A new board, or a new name for one. */
export function NameDialog({
  board,
  onDone,
  onClose,
}: {
  board?: BoardSummary
  onDone?: (id: string) => void
  onClose: () => void
}) {
  const writes = useBoardWrites()
  const [name, setName] = useState(board?.name ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const form = useId()
  const valid = BoardNameSchema.safeParse(name)
  async function save() {
    if (!valid.success || busy) return
    if (valid.data === board?.name) return onClose()
    setBusy(true)
    setError(null)
    try {
      if (board) await writes.rename(board.id, valid.data)
      else onDone?.((await writes.make(valid.data)).id)
      onClose()
    } catch (failure) {
      setError(problemOf(failure, 'Couldn’t save the name. Try again.'))
      setBusy(false)
    }
  }
  return (
    <MoveFrame
      title={board ? 'Rename the board' : 'New board'}
      onClose={busy ? undefined : onClose}
      foot={
        <>
          <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            form={form}
            className="btn primary"
            disabled={busy || !valid.success}
          >
            {busy ? 'Saving…' : board ? 'Rename' : 'Make the board'}
          </button>
        </>
      }
    >
      <form
        id={form}
        className="board-name"
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <label>
          <span>Name</span>
          <input
            className="field"
            autoFocus
            autoComplete="off"
            maxLength={120}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        {error && <p role="alert">{error}</p>}
      </form>
    </MoveFrame>
  )
}

function DeleteDialog({
  board,
  onDone,
  onClose,
}: {
  board: BoardSummary
  onDone: () => void
  onClose: () => void
}) {
  const writes = useBoardWrites()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function remove() {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await writes.remove(board.id)
      onClose()
      onDone()
    } catch (failure) {
      setError(problemOf(failure, 'Couldn’t delete the board. Try again.'))
      setBusy(false)
    }
  }
  return (
    <MoveFrame
      title={`Delete “${board.name}”?`}
      onClose={busy ? undefined : onClose}
      foot={
        <>
          <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn danger"
            disabled={busy}
            onClick={() => void remove()}
          >
            {busy ? 'Deleting…' : 'Delete the board'}
          </button>
        </>
      }
    >
      <p>The board and every card on it go, for you and for the agents.</p>
      {error && <p role="alert">{error}</p>}
    </MoveFrame>
  )
}
