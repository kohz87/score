import { useRef, useState, type FormEvent } from 'react'
import { newId } from '../../../data/ids.ts'
import { knowledgeFailure, UnsavedDraftError } from '../knowledge-queries.ts'
import { useAgentMemory, useMemoryFolderActions } from './memory-queries.ts'

/** The line "Something <agent> should remember": one fact more, in this note or in "About its work". */
export function MemoryAdd({
  agentId,
  name,
  path,
  focused = false,
  before,
  onAdded,
}: {
  agentId: string
  name: string
  path?: string
  /** After a fact the note is opened again with it; the next one can be typed right away. */
  focused?: boolean
  /** Saves the open note first; false when that failed. */
  before?: () => Promise<boolean>
  onAdded: () => void
}) {
  const [text, setText] = useState('')
  const [failure, setFailure] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const { add } = useMemoryFolderActions()
  const kept = useAgentMemory(agentId).data?.kept
  const attempt = useRef<{ text: string; key: string } | null>(null)
  const words = `Something ${name} should remember`

  async function submit(event: FormEvent) {
    event.preventDefault()
    const fact = text.trim()
    if (!fact || busy) return
    if (attempt.current?.text !== fact) attempt.current = { text: fact, key: newId() }
    setBusy(true)
    setFailure(null)
    try {
      if (before && !(await before())) throw new UnsavedDraftError()
      const { key } = attempt.current
      await add.mutateAsync({ agentId, text: fact, key, ...(path ? { path } : {}) })
      attempt.current = null
      setText('')
      onAdded()
    } catch (error) {
      setFailure(error)
    } finally {
      setBusy(false)
    }
  }
  // Hermes writes its own memory; only summaries of chats are here.
  if (kept === undefined || kept === 'outside') return null
  return (
    <form className="kn-mem-add" onSubmit={(event) => void submit(event)}>
      <div>
        <input
          aria-label={words}
          placeholder={words}
          maxLength={2000}
          value={text}
          autoFocus={focused}
          onChange={(event) => setText(event.target.value)}
        />
        <button type="submit" className="kn-primary" disabled={busy || !text.trim()}>
          {busy ? 'Adding…' : 'Add'}
        </button>
      </div>
      {path && <p className="kn-muted">History keeps what you correct until you forget it.</p>}
      {failure !== null && <p role="alert">{knowledgeFailure(failure, 'add it')}</p>}
    </form>
  )
}
