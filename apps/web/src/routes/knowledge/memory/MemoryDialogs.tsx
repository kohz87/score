import { Modal } from '../KnowledgeDialogs.tsx'
import { baseName } from '../knowledge-paths.ts'
import { knowledgeFailure } from '../knowledge-queries.ts'
import { crossingAhead, type Crossing, type Reader } from './memory-places.ts'

/** Forgetting can't be undone, unlike the delete of another note: that is said before. */
export function ForgetDialog({
  path,
  reader,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  path: string
  reader: Reader | null
  busy: boolean
  error: unknown
  onConfirm: () => void
  onClose: () => void
}) {
  return (
    <Modal title={`Forget “${baseName(path)}”?`} onClose={onClose}>
      <div className="kn-mem-decide" data-protected="block">
        <p>
          {reader && `${reader.name} will no longer know this. `}
          The note and its history are removed, also from the chat where it was written. This can’t
          be undone.
        </p>
        {error != null && <p role="alert">{knowledgeFailure(error, 'forget it')}</p>}
        <div className="kn-actions">
          <button type="button" className="kn-primary" disabled={busy} onClick={onConfirm}>
            {busy ? 'Forgetting…' : 'Forget it'}
          </button>
          <button type="button" onClick={onClose}>
            Keep it
          </button>
        </div>
      </div>
    </Modal>
  )
}

/** A move that changes who sees the note. */
export function MemoryMoveDialog({
  path,
  change,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  path: string
  change: Crossing
  busy: boolean
  error: unknown
  onConfirm: () => void
  onClose: () => void
}) {
  const title =
    change.kind === 'shared'
      ? `Share “${baseName(path)}” with every agent?`
      : change.reader
        ? `Move “${baseName(path)}” to what ${change.reader.name} remembers?`
        : `Keep “${baseName(path)}” from every agent?`
  return (
    <Modal title={title} onClose={onClose}>
      <div className="kn-mem-decide" data-protected="block">
        <p>{crossingAhead(change)}</p>
        {error != null && <p role="alert">{knowledgeFailure(error, 'move it')}</p>}
        <div className="kn-actions">
          <button type="button" className="kn-primary" disabled={busy} onClick={onConfirm}>
            {busy ? 'Moving…' : 'Move it'}
          </button>
          <button type="button" onClick={onClose}>
            Leave it
          </button>
        </div>
      </div>
    </Modal>
  )
}
