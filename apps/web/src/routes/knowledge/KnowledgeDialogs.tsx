import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { knowledgeFailure, useNote } from './knowledge-queries.ts'
import { baseName, normalizeNewPath } from './knowledge-paths.ts'

export function Modal({
  title,
  className,
  onClose,
  children,
}: {
  title: string
  className?: string
  onClose: () => void
  children: ReactNode
}) {
  const titleId = useId()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const before = document.activeElement
    const dialog = ref.current
    dialog?.querySelector<HTMLElement>('input, button')?.focus()
    return () => {
      // Back to what opened it, unless somebody is elsewhere already.
      const now = document.activeElement
      if (before instanceof HTMLElement && (!now || now === document.body || dialog?.contains(now)))
        before.focus()
    }
  }, [])
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
    } else if (event.key === 'Tab') {
      const controls = ref.current?.querySelectorAll<HTMLElement>(
        'input:not(:disabled), select:not(:disabled), button:not(:disabled), a[href]',
      )
      const first = controls?.[0]
      const last = controls?.[controls.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last?.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first?.focus()
      }
    }
  }
  return (
    <div
      className="kn-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        ref={ref}
        className={className ? `kn-dialog ${className}` : 'kn-dialog'}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={onKeyDown}
      >
        <h2 id={titleId}>{title}</h2>
        {children}
      </div>
    </div>
  )
}

export function NewNoteDialog({
  initial,
  busy,
  error,
  onSubmit,
  onClose,
}: {
  initial: string
  busy: boolean
  error: unknown
  onSubmit: (path: string) => void
  onClose: () => void
}) {
  const [value, setValue] = useState(initial)
  const path = normalizeNewPath(value)
  function submit(event: FormEvent) {
    event.preventDefault()
    if (path) onSubmit(path)
  }
  return (
    <Modal title="New note" onClose={onClose}>
      <form onSubmit={submit}>
        <label>
          Path in Knowledge
          <input
            value={value}
            maxLength={500}
            placeholder="projects/ideas/launch plan"
            onChange={(event) => setValue(event.target.value)}
          />
        </label>
        <p className="kn-muted">
          Folders are created as needed. <code>.md</code> is added for you.
        </p>
        {error != null && <p role="alert">{knowledgeFailure(error, 'create the note')}</p>}
        <div className="kn-actions">
          <button type="submit" className="kn-primary" disabled={!path || busy}>
            {busy ? 'Creating…' : 'Create note'}
          </button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  )
}

/** What the person types for a document's new path: trimmed, no leading slash, the file type stays as typed. */
function normalizeFilePath(input: string): string | null {
  const cleaned = input
    .trim()
    .replace(/^\/+/, '')
    .replace(/\/{2,}/g, '/')
  return !cleaned || cleaned.endsWith('/') ? null : cleaned
}

export function MoveDialog({
  from,
  document = false,
  busy,
  error,
  says,
  onSubmit,
  onClose,
}: {
  from: string
  /** A document (PDF, ...) rather than a note: the file type is kept and there are no links to update. */
  document?: boolean
  busy: boolean
  error: unknown
  /** What the move to that path would change for who sees it. */
  says?: (to: string) => string | null
  onSubmit: (to: string, updateLinks: boolean) => void
  onClose: () => void
}) {
  const [value, setValue] = useState(from)
  const [updateLinks, setUpdateLinks] = useState(true)
  const to = document ? normalizeFilePath(value) : normalizeNewPath(value)
  const warning = to && says ? says(to) : null
  return (
    <Modal
      title={`Rename or move ${document ? from.split('/').pop() : baseName(from)}`}
      onClose={onClose}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (to && to !== from) onSubmit(to, updateLinks)
        }}
      >
        <label>
          New path
          <input value={value} maxLength={500} onChange={(event) => setValue(event.target.value)} />
        </label>
        {warning && (
          <p className="kn-mem-says" role="status" data-protected="block">
            {warning}
          </p>
        )}
        {!document && (
          <label className="kn-check">
            <input
              type="checkbox"
              checked={updateLinks}
              onChange={(event) => setUpdateLinks(event.target.checked)}
            />
            Update links in other notes
          </label>
        )}
        {error != null && (
          <p role="alert">
            {knowledgeFailure(error, document ? 'move the file' : 'move the note')}
          </p>
        )}
        <div className="kn-actions">
          <button type="submit" className="kn-primary" disabled={!to || to === from || busy}>
            {busy ? 'Moving…' : 'Move'}
          </button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  )
}

export function DeleteDialog({
  path,
  document = false,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  path: string
  document?: boolean
  busy: boolean
  error: unknown
  onConfirm: () => void
  onClose: () => void
}) {
  // The open note is already cached; a note outside history has no earlier version to fall back on.
  const note = useNote(document ? null : path)
  const unversioned = note.data?.versioned === false
  return (
    <Modal title={`Delete ${document ? path.split('/').pop() : baseName(path)}?`} onClose={onClose}>
      <p>
        {document
          ? 'The file is removed from Knowledge. If it is versioned in git (files up to 10 MB), its history keeps the last version; larger files are gone for good.'
          : unversioned
            ? 'The note is removed from Knowledge. There is no earlier version to restore: .gitignore excludes this folder, so Score doesn’t keep it in history.'
            : 'The note is removed from Knowledge. If git is available, its history keeps every earlier version.'}
      </p>
      {error != null && (
        <p role="alert">
          {knowledgeFailure(error, document ? 'delete the file' : 'delete the note')}
        </p>
      )}
      <div className="kn-actions">
        <button type="button" className="kn-primary" disabled={busy} onClick={onConfirm}>
          {busy ? 'Deleting…' : document ? 'Delete file' : 'Delete note'}
        </button>
        <button type="button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </Modal>
  )
}

/** 3.14.5 (owner): rename or move a folder with everything in it. */
export function FolderMoveDialog({
  from,
  busy,
  error,
  onSubmit,
  onClose,
}: {
  from: string
  busy: boolean
  error: unknown
  onSubmit: (to: string, updateLinks: boolean) => void
  onClose: () => void
}) {
  const [value, setValue] = useState(from)
  const [updateLinks, setUpdateLinks] = useState(true)
  const to = normalizeFilePath(value)
  const inside = to !== null && to.startsWith(`${from}/`)
  return (
    <Modal title={`Rename or move the folder ${from.split('/').pop()}`} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (to && to !== from && !inside) onSubmit(to, updateLinks)
        }}
      >
        <label>
          New folder path
          <input value={value} maxLength={500} onChange={(event) => setValue(event.target.value)} />
        </label>
        <label className="kn-check">
          <input
            type="checkbox"
            checked={updateLinks}
            onChange={(event) => setUpdateLinks(event.target.checked)}
          />
          Update links in other notes
        </label>
        {inside && <p role="alert">A folder can’t move into itself.</p>}
        {error != null && <p role="alert">{knowledgeFailure(error, 'move the folder')}</p>}
        <div className="kn-actions">
          <button
            type="submit"
            className="kn-primary"
            disabled={!to || to === from || inside || busy}
          >
            {busy ? 'Moving…' : 'Move folder'}
          </button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  )
}

/** Deleting a folder keeps what is in it: it goes to the Inbox, and that is said before. */
export function FolderDeleteDialog({
  path,
  notes,
  files,
  folders,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  path: string
  notes: number
  files: number
  folders: number
  busy: boolean
  error: unknown
  onConfirm: () => void
  onClose: () => void
}) {
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  const kept = [
    notes > 0 && plural(notes, 'note', 'notes'),
    files > 0 && plural(files, 'file', 'files'),
  ].filter(Boolean)
  const isInbox = /^inbox$/i.test(path)
  return (
    <Modal title={`Delete the folder ${path.split('/').pop()}?`} onClose={onClose}>
      <p>
        {kept.length === 0
          ? folders === 0
            ? 'The folder is empty.'
            : `Its ${plural(folders, 'empty folder goes', 'empty folders go')} too.`
          : isInbox
            ? 'The notes of a deleted folder go to the Inbox, so the Inbox can only go when it is empty.'
            : `Its ${kept.join(' and ')} move to the Inbox, and links to them follow. Nothing is deleted but the folder${folders > 0 ? ` and ${plural(folders, 'folder', 'folders')} in it` : ''}.`}
      </p>
      {error != null && <p role="alert">{knowledgeFailure(error, 'delete the folder')}</p>}
      <div className="kn-actions">
        {!(isInbox && kept.length > 0) && (
          <button type="button" className="kn-primary" disabled={busy} onClick={onConfirm}>
            {busy
              ? 'Deleting…'
              : kept.length === 0
                ? 'Delete folder'
                : 'Delete folder, keep the notes'}
          </button>
        )}
        <button type="button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </Modal>
  )
}

export function NewFolderDialog({
  parent,
  busy,
  error,
  onSubmit,
  onClose,
}: {
  parent: string
  busy: boolean
  error: unknown
  onSubmit: (path: string) => void
  onClose: () => void
}) {
  const [value, setValue] = useState(parent === '' ? '' : `${parent}/`)
  const path = normalizeFilePath(value)
  return (
    <Modal title="New folder" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (path) onSubmit(path)
        }}
      >
        <label>
          Folder path
          <input
            value={value}
            maxLength={500}
            placeholder="projects/contracts"
            onChange={(event) => setValue(event.target.value)}
          />
        </label>
        {error != null && <p role="alert">{knowledgeFailure(error, 'create the folder')}</p>}
        <div className="kn-actions">
          <button type="submit" className="kn-primary" disabled={!path || busy}>
            {busy ? 'Creating…' : 'Create folder'}
          </button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  )
}
