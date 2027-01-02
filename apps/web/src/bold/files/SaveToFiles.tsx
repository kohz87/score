import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { FileLink } from '../../routes/chat/FileLink.tsx'
import { useRoomFiles } from '../../routes/chat/message-files.ts'
import { fileNameFor } from '../../routes/chat/typed-code.ts'
import { workspaceFailure } from '../../data/folder-files.ts'
import { useWorkspace, workspaceKey } from '../../routes/team/workspace-queries.ts'
import { NoFolder } from '../agent-page/NoFolder.tsx'
import { saveNew } from './save-new.ts'

/** Saves a code block of the chat as a new file in the agent's folder, under a name the person can change first. */
export function SaveToFiles({
  code,
  ending,
  title,
  agentId,
  agentName,
  jobId,
  onClose,
}: {
  code: string
  ending: string
  /** Where the code doesn't say it itself. */
  title?: string
  agentId: string
  agentName: string
  jobId: string | null
  onClose: () => void
}) {
  const client = useQueryClient()
  const files = useRoomFiles()
  const folder = useWorkspace(agentId)
  const [name, setName] = useState(() => fileNameFor(ending, code, title))
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const root = folder.data?.root

  // The code block has no form around it that Enter could send.
  async function save() {
    if (busy || !root || name.trim() === '') return
    setBusy(true)
    setProblem(null)
    try {
      setSaved(await saveNew(agentId, root, name.trim(), code))
      void client.invalidateQueries({ queryKey: [...workspaceKey(agentId), 'tree'] })
    } catch (error) {
      setProblem(workspaceFailure(error, 'save this file'))
      void folder.refetch()
    } finally {
      setBusy(false)
    }
  }

  let body
  if (saved)
    body = (
      <>
        <p role="status">
          Saved as{' '}
          <FileLink
            row={`chip:saved:${agentId}/${saved}`}
            addressFrom={(search) =>
              files?.linkFor(jobId, { agentId, path: saved }, search) ?? null
            }
          >
            {saved}
          </FileLink>{' '}
          in {agentName}’s folder.
        </p>
        <button type="button" className="btn sm ghost" onClick={onClose}>
          Close
        </button>
      </>
    )
  else if (folder.isPending) body = <p role="status">Looking at {agentName}’s folder…</p>
  else if (folder.error) body = <LoadProblem error={folder.error} what="its folder" />
  else if (!folder.data.available)
    body = (
      <NoFolder agentId={agentId} name={agentName}>
        <p role="alert">{folder.data.reason ?? 'Its folder can’t be used now.'}</p>
      </NoFolder>
    )
  else
    body = (
      <>
        <label>
          <span>Name</span>
          <input
            className="field mono"
            autoFocus
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={200}
            value={name}
            disabled={busy}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) void save()
              if (event.key === 'Escape') {
                event.stopPropagation()
                onClose()
              }
            }}
          />
        </label>
        <button
          type="button"
          className="btn sm primary"
          disabled={busy || name.trim() === ''}
          onClick={() => void save()}
        >
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className="btn sm ghost" disabled={busy} onClick={onClose}>
          Cancel
        </button>
        {problem && <p role="alert">{problem}</p>}
      </>
    )
  return (
    <div className="bold-save-file" role="group" aria-label="Save to Files" data-testid="save-file">
      {body}
    </div>
  )
}
