import { useState } from 'react'
import { Modal } from '../KnowledgeDialogs.tsx'
import { baseName } from '../knowledge-paths.ts'
import { knowledgeFailure } from '../knowledge-queries.ts'
import { crossingAhead, gitWords, type Crossing, type Reader } from './memory-places.ts'
import { useKept, useMemoryFolderActions } from './memory-queries.ts'

/** What Git still has of it, before the person answers. An answer that doesn't come counts as "may be". */
export function GitLine({ kept }: { kept: ReturnType<typeof useKept> }) {
  if (kept.isPending) return <p role="status">Looking for older copies…</p>
  const words = gitWords(kept.data?.git ?? 'maybe')
  return words && <p>{words}</p>
}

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
  const kept = useKept(path)
  return (
    <Modal title={`Forget “${baseName(path)}”?`} onClose={onClose}>
      <div className="kn-mem-decide" data-protected="block">
        <p>
          {reader && `${reader.name} will no longer know this. `}
          The note and its history are removed, also from the chat where it was written. This can’t
          be undone.
        </p>
        <GitLine kept={kept} />
        {error != null && <p role="alert">{knowledgeFailure(error, 'forget it')}</p>}
        <div className="kn-actions">
          <button
            type="button"
            className="kn-primary"
            disabled={busy || kept.isPending}
            onClick={onConfirm}
          >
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

/** One line for good: out of the note, its older versions and the chat where it was written. */
export function ForgetLineDialog({
  path,
  reader,
  before,
  onDone,
  onClose,
}: {
  path: string
  reader: Reader | null
  /** Saves what is typed; false when that failed. */
  before: () => Promise<boolean>
  onDone: () => void
  onClose: () => void
}) {
  const kept = useKept(path)
  const { forget } = useMemoryFolderActions()
  const [line, setLine] = useState<string | null>(null)
  const lines = kept.data?.lines ?? []
  async function confirm() {
    if (line === null || !(await before())) return
    await forget.mutateAsync({ path, line }).then(onDone, () => undefined)
  }
  return (
    <Modal title="Forget a line?" onClose={onClose}>
      <div className="kn-mem-decide" data-protected="block">
        <p>
          {reader && `${reader.name} will no longer know it. `}
          The line is removed from this note, its older versions and the chat where it was written.
          This can’t be undone.
        </p>
        <GitLine kept={kept} />
        {kept.isError && <p role="alert">{knowledgeFailure(kept.error, 'load its lines')}</p>}
        {kept.data && lines.length === 0 && <p>This note has no lines.</p>}
        {lines.length > 0 && (
          <fieldset className="kn-mem-lines">
            <legend className="kn-sr">Lines of this note</legend>
            {lines.map(({ id, text, now }) => (
              <label key={id} className="kn-radio">
                <input
                  type="radio"
                  name="kn-mem-line"
                  checked={line === id}
                  onChange={() => setLine(id)}
                />
                <span>
                  {text}
                  {!now && <em> Only in an older version</em>}
                </span>
              </label>
            ))}
          </fieldset>
        )}
        {forget.isError && <p role="alert">{knowledgeFailure(forget.error, 'forget it')}</p>}
        <div className="kn-actions">
          <button
            type="button"
            className="kn-primary"
            disabled={line === null || forget.isPending}
            onClick={() => void confirm()}
          >
            {forget.isPending ? 'Forgetting…' : 'Forget this line'}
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
  // Only a note that becomes private has something to say about the copies there are.
  const kept = useKept(change.kind === 'private' ? path : null)
  const looking = change.kind === 'private' && kept.isPending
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
        {change.kind === 'private' && <GitLine kept={kept} />}
        {error != null && <p role="alert">{knowledgeFailure(error, 'move it')}</p>}
        <div className="kn-actions">
          <button
            type="button"
            className="kn-primary"
            disabled={busy || looking}
            onClick={onConfirm}
          >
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
