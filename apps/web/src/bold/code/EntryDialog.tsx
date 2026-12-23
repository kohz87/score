import { useId, useRef, useState } from 'react'
import { ApiError } from '../../data/api.ts'
import { workspaceFailure } from '../../data/folder-files.ts'
import { newId } from '../../data/ids.ts'
import { MoveFrame } from '../move-from-hermes/MoveFrame.tsx'
import { makeEntry, moveEntry, removeEntry } from './code-api.ts'
import { joined, nameOf, parentOf, written } from './code-words.ts'
import type { Entry } from './CodeTree.tsx'
import type { EntryAct } from './EntryMenu.tsx'
import type { FolderKey } from './tabs-model.ts'

interface Props {
  folder: FolderKey
  entry: Entry
  /** Names of files under it with texts that aren't saved. */
  unsaved: readonly string[]
  onDone: (path: string) => void
  onClose: () => void
}

export function EntryDialog({ act, ...props }: Props & { act: EntryAct }) {
  return act === 'delete' ? <DeleteDialog {...props} /> : <NameDialog act={act} {...props} />
}

const TITLES = { 'new-file': 'New file', 'new-folder': 'New folder', rename: 'Rename' } as const

/** A new file or folder in this one, or another name for it. */
function NameDialog({ act, folder, entry, onDone, onClose }: Props & { act: keyof typeof TITLES }) {
  const renames = act === 'rename'
  const place = renames ? parentOf(entry.path) : entry.path
  const [name, setName] = useState(renames ? nameOf(entry.path) : '')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const form = useId()
  // The same request again, when its answer got lost, is one request.
  const sent = useRef({ path: '', id: '' })
  const path = joined(place, name.trim())
  const ready = name.trim() !== '' && !busy
  async function save() {
    if (!ready) return
    if (renames && path === entry.path) return onClose()
    setBusy(true)
    setProblem(null)
    if (sent.current.path !== path) sent.current = { path, id: newId() }
    try {
      if (renames) await moveEntry(folder, entry.path, path, sent.current.id)
      else await makeEntry(folder, path, act === 'new-folder' ? 'dir' : 'file', sent.current.id)
      onClose()
      onDone(path)
    } catch (error) {
      setProblem(workspaceFailure(error, renames ? 'rename it' : 'make it'))
      setBusy(false)
    }
  }
  return (
    <MoveFrame
      title={renames ? `Rename “${written(nameOf(entry.path))}”` : TITLES[act]}
      onClose={busy ? undefined : onClose}
      foot={
        <>
          <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form={form} className="btn primary" disabled={!ready}>
            {busy ? 'Saving…' : renames ? 'Rename' : 'Make it'}
          </button>
        </>
      }
    >
      <form
        id={form}
        className="code-form"
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <label>
          <span>{place === '' ? 'Name' : `Name, in ${written(place)}`}</span>
          <input
            className="field"
            autoFocus
            autoComplete="off"
            spellCheck={false}
            maxLength={255}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        {problem && <p role="alert">{problem}</p>}
      </form>
    </MoveFrame>
  )
}

function DeleteDialog({ folder, entry, unsaved, onDone, onClose }: Props) {
  const [busy, setBusy] = useState(false)
  const [full, setFull] = useState(false)
  const [typed, setTyped] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const name = nameOf(entry.path)
  async function remove() {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      await removeEntry(folder, entry.path, full)
      onClose()
      onDone(entry.path)
    } catch (error) {
      if (error instanceof ApiError && error.code === 'not_empty') setFull(true)
      else setProblem(workspaceFailure(error, 'delete it'))
      setBusy(false)
    }
  }
  return (
    <MoveFrame
      title={full ? `“${written(name)}” isn’t empty` : `Delete “${written(name)}”?`}
      onClose={busy ? undefined : onClose}
      foot={
        <>
          <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn danger"
            disabled={busy || (full && typed !== name)}
            onClick={() => void remove()}
          >
            {busy ? 'Deleting…' : full ? 'Delete everything in it' : 'Delete'}
          </button>
        </>
      }
    >
      <p>
        {full
          ? 'Everything in this folder goes with it. Type its name to delete it.'
          : 'It is deleted from the disk, and this can’t be undone here.'}
      </p>
      {unsaved.length > 0 && (
        <p>What isn’t saved goes too: {unsaved.map((path) => written(nameOf(path))).join(', ')}.</p>
      )}
      {full && (
        <label className="code-form">
          <span>Name of the folder</span>
          <input
            className="field"
            autoFocus
            autoComplete="off"
            spellCheck={false}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
        </label>
      )}
      {problem && <p role="alert">{problem}</p>}
    </MoveFrame>
  )
}
