import { CODE_COMMENT_MAX, type AgentSummary } from '@score/contract'
import { useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { newId } from '../../data/ids.ts'
import { agentDisplayName } from '../bold-agents.ts'
import { addComment } from './code-api.ts'
import { remember, remembered } from './code-links.ts'
import { inFolder } from './code-queries.ts'
import { NO_KEYS, sentenceOf } from './code-words.ts'
import { isUnsaved, partsOfKey, type FolderKey, type OpenFile } from './tabs-model.ts'
import type { TabsSession } from './tabs-session.ts'

const ONLY_ME = ''

/** A comment on one line: to an agent, as a message in its chat, or a note for oneself. */
export function CommentForm({
  folder,
  file,
  session,
  receivers,
}: {
  folder: FolderKey
  file: OpenFile & { note: { line: number; text: string }; text: string }
  session: TabsSession
  receivers: readonly AgentSummary[]
}) {
  const { ref } = partsOfKey(folder)
  const client = useQueryClient()
  const { line, text } = file.note
  const last = remembered(`sendTo.${ref}`)
  const [chosen, setChosen] = useState<string | null>(null)
  const wanted = chosen ?? last ?? receivers[0]?.id
  const sendTo = receivers.find(({ id }) => id === wanted)?.id ?? ONLY_ME
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const sent = useRef({ what: '', id: '' })
  const lineText = file.text.split('\n')[line - 1]
  // The server compares the line with the one on the disk.
  const waits = isUnsaved(file) || lineText === undefined
  async function add() {
    if (busy || waits || text.trim() === '') return
    setBusy(true)
    setProblem(null)
    const comment = { path: file.path, line, lineText, text, sendTo: sendTo || null }
    const what = JSON.stringify(comment)
    // The same comment again, when its answer got lost, is one comment.
    if (sent.current.what !== what) sent.current = { what, id: newId() }
    try {
      await addComment(ref, comment, sent.current.id)
      remember(`sendTo.${ref}`, sendTo)
      session.note(folder, file.path, null)
      await client.invalidateQueries({ queryKey: inFolder(ref, 'comments') })
    } catch (error) {
      setProblem(sentenceOf(error, 'The comment wasn’t added. Try again.'))
      setBusy(false)
    }
  }
  return (
    <form
      className="code-comment-form"
      aria-label={`Comment on line ${line}`}
      onSubmit={(event) => {
        event.preventDefault()
        void add()
      }}
    >
      <label>
        <span>Comment on line {line}</span>
        <textarea
          key={line}
          className="field"
          autoFocus
          rows={2}
          maxLength={CODE_COMMENT_MAX}
          readOnly={busy}
          value={text}
          onChange={(event) => session.note(folder, file.path, { line, text: event.target.value })}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return
            event.preventDefault()
            void add()
          }}
        />
      </label>
      <p>{NO_KEYS}</p>
      {waits && <p>Save the file first: a comment stands on a line as it is on the disk.</p>}
      {problem && <p role="alert">{problem}</p>}
      <div className="code-form-row">
        <select
          className="code-select"
          aria-label="Who gets it"
          value={sendTo}
          onChange={(event) => setChosen(event.target.value)}
        >
          {receivers.map((agent) => (
            <option key={agent.id} value={agent.id}>
              To {agentDisplayName(agent)}
            </option>
          ))}
          <option value={ONLY_ME}>Only for me</option>
        </select>
        <button
          type="button"
          className="btn sm ghost"
          disabled={busy}
          onClick={() => session.note(folder, file.path, null)}
        >
          Cancel
        </button>
        <button
          type="submit"
          className="btn sm primary"
          disabled={busy || waits || text.trim() === ''}
        >
          {busy ? 'Adding…' : 'Add comment'}
        </button>
      </div>
    </form>
  )
}
