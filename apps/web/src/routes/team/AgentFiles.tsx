import type { AgentDetail } from '@score/contract'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { ApiError, apiFetch } from '../../data/api.ts'
import {
  fileKey,
  filePath,
  parseConflict,
  parseDiff,
  parseEtag,
  useAgentFile,
  type AgentFileName,
} from './file-queries.ts'
import { newId } from '../../data/ids.ts'

// The Profile card (v2 prototype): both texts, one under the other. The words over each say what it is for; its title
// names the file that holds it.
const labels = {
  'SOUL.md': { name: 'Persona', hint: 'who it is and how it talks' },
  'AGENTS.md': { name: 'Instructions', hint: 'how it works and what it reports' },
} satisfies Record<AgentFileName, { name: string; hint: string }>

function DiffView({ diff, label }: { diff: string; label: string }) {
  if (!diff) return <p className="team-muted-strong">No changes.</p>
  return (
    <pre className="team-diff" aria-label={label} tabIndex={0}>
      {diff
        .replace(/\n$/, '')
        .split('\n')
        .map((line, index) => (
          <span
            key={index}
            data-kind={
              line.startsWith('@@')
                ? 'hunk'
                : line[0] === '+'
                  ? 'add'
                  : line[0] === '-'
                    ? 'del'
                    : 'ctx'
            }
          >
            {line}
            {'\n'}
          </span>
        ))}
    </pre>
  )
}

// A draft keeps the content and etag it was based on, so reading the file again can never
// rebase old text onto a newer server version.
type FileDraft = { text: string; base: { content: string; etag: string } }

export function AgentFiles({ agent }: { agent: AgentDetail }) {
  return (
    <div className="bold-agent-files">
      <h2 id="team-files-heading">Profile</h2>
      {(['SOUL.md', 'AGENTS.md'] as const).map((file) => (
        <FileEditor key={file} agentId={agent.id} file={file} />
      ))}
    </div>
  )
}

function FileEditor({ agentId, file }: { agentId: string; file: AgentFileName }) {
  const [draft, setDraft] = useState<FileDraft>()
  const text = useRef<HTMLTextAreaElement>(null)
  const queryClient = useQueryClient()
  const loaded = useAgentFile(agentId, file)
  const [preview, setPreview] = useState<string | null>(null)
  const [conflict, setConflict] = useState<{ etag: string; diff: string } | null>(null)
  const [saved, setSaved] = useState(false)
  const base = draft?.base ?? loaded.data
  const value = draft?.text ?? base?.content ?? ''
  const changed = base !== undefined && value !== base.content
  const latest = useRef(value)
  useEffect(() => {
    latest.current = value
  })

  /** The buttons go when there is nothing to save: whoever pressed one goes on in the text. */
  function keepFocus() {
    if (document.activeElement?.closest('.team-file-actions')) text.current?.focus()
  }

  const previewMutation = useMutation({
    mutationFn: async () =>
      parseDiff(
        await apiFetch(`${filePath(agentId, file)}/preview`, {
          method: 'POST',
          body: JSON.stringify({ content: value }),
        }),
      ),
    onSuccess: setPreview,
  })
  const save = useMutation({
    mutationFn: async (submit: { content: string; etag: string }) => {
      return parseEtag(
        await apiFetch(filePath(agentId, file), {
          method: 'PUT',
          headers: { 'Idempotency-Key': newId() },
          body: JSON.stringify(submit),
        }),
      )
    },
    onSuccess(etag, submit) {
      queryClient.setQueryData(fileKey(agentId, file), { content: submit.content, etag })
      void queryClient.invalidateQueries({ queryKey: ['team', 'detail', agentId], exact: true })
      // Edits typed while the request was in flight stay a draft on top of what was saved.
      setDraft((now) =>
        !now || now.text === submit.content
          ? undefined
          : { text: now.text, base: { content: submit.content, etag } },
      )
      setPreview(null)
      setConflict(null)
      setSaved(latest.current === submit.content)
      keepFocus()
    },
    onError(error) {
      if (error instanceof ApiError && error.status === 409) {
        const details = parseConflict(error.details)
        if (details) {
          setConflict(details)
          setSaved(false)
        }
      }
    },
  })
  async function reloadTheirs() {
    const result = await loaded.refetch()
    if (result.data) {
      setDraft(undefined)
      setConflict(null)
      setPreview(null)
      save.reset()
    }
  }

  if (loaded.isPending) return <p role="status">Loading {file}…</p>
  if (loaded.isError || !loaded.data)
    return (
      <div>
        <LoadProblem error={loaded.error} what={file} />
        <button type="button" onClick={() => void loaded.refetch()}>
          Try again
        </button>
      </div>
    )
  const fresh = loaded.data
  const data = base ?? fresh
  const failure =
    save.isError && !conflict
      ? save.error instanceof ApiError && save.error.code === 'not_paired'
        ? 'Pair this browser using the link in the server terminal to save changes.'
        : save.error instanceof ApiError && save.error.status === 413
          ? `${file} is larger than 256 KB.`
          : 'Couldn’t save. Try again.'
      : null
  return (
    <form
      className="team-file-editor"
      onSubmit={(event) => {
        event.preventDefault()
        setSaved(false)
        save.mutate({ content: value, etag: data.etag })
      }}
    >
      <label htmlFor={`file-${file}`} title={file}>
        <b id={`file-${file}-name`}>{labels[file].name}</b>{' '}
        <span className="muted">{labels[file].hint}</span>
      </label>
      <textarea
        ref={text}
        aria-label={`${file} contents`}
        id={`file-${file}`}
        className="team-file-text"
        spellCheck={false}
        value={value}
        onChange={(event) => {
          const text = event.target.value
          setDraft(
            text === data.content && data.etag === fresh.etag ? undefined : { text, base: data },
          )
          setPreview(null)
          setSaved(false)
        }}
      />
      {(changed || save.isPending) && (
        <div className="team-file-actions">
          <button
            type="submit"
            className="team-primary"
            disabled={!changed || save.isPending}
            aria-describedby={`file-${file}-name`}
          >
            {save.isPending ? 'Saving…' : 'Save'}
          </button>
          <button
            type="button"
            disabled={!changed || previewMutation.isPending}
            onClick={() => previewMutation.mutate()}
          >
            Preview changes
          </button>
          {changed && (
            <button
              type="button"
              onClick={() => {
                keepFocus()
                setDraft(undefined)
                setPreview(null)
                setConflict(null)
              }}
            >
              Discard changes
            </button>
          )}
        </div>
      )}
      <span role="status" className="team-muted-strong">
        {saved ? `Saved ${file}.` : ''}
      </span>
      {previewMutation.isError && <p role="alert">Couldn’t preview changes. Try again.</p>}
      {failure && <p role="alert">{failure}</p>}
      {preview !== null && !conflict && (
        <div>
          <h3>Changes</h3>
          <DiffView diff={preview} label="Changes to save" />
        </div>
      )}
      {conflict && (
        <div className="team-conflict" role="alert">
          <h3>{file} changed while you were editing</h3>
          <p>
            Someone else saved a newer version. This is what would change if your version replaced
            theirs.
          </p>
          <DiffView diff={conflict.diff} label="Their version compared with yours" />
          <div className="team-file-actions">
            <button type="button" onClick={() => void reloadTheirs()}>
              Reload theirs
            </button>
            <button
              type="button"
              className="team-primary"
              disabled={save.isPending}
              onClick={() => {
                setSaved(false)
                save.mutate({ content: value, etag: conflict.etag })
              }}
            >
              Overwrite with mine
            </button>
          </div>
        </div>
      )}
    </form>
  )
}
