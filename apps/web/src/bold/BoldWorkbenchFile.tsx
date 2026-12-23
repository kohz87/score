import type { AgentSummary, Workbench } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'
import { ApiError } from '../data/api.ts'
import { CodeBlock, Markdown } from '../routes/chat/Markdown.tsx'
import { CsvTable, mediaUrl } from '../routes/chat/DocumentPreview.tsx'
import { fetchFile, fileUrl } from '../routes/team/workspace-queries.ts'
import { boldAgentWorkspaceLink } from './bold-links.ts'
import { AgentName } from './BoldWorkbenchAgentName.tsx'
import { agentFileLink } from './chats/files-model.ts'
import { CopyButton, PanelFileFrame } from './PanelFileFrame.tsx'
import {
  fileKind,
  fileLanguage,
  hasPreview,
  hasScripts,
  readableText,
  type FileKind,
} from './file-kind.ts'
import './bold-workbench-file.css'

type Draft = Workbench['drafts'][number]
const MAX_SHOWN = 512 * 1024

/** The file's address; `extra` is `download` (saved, not shown) or `page` (HTML in its sandbox). */
function address(draft: Draft, extra?: 'download' | 'page'): string {
  if (draft.target.kind === 'workspace') {
    const url = fileUrl(draft.agentId, draft.target.path, extra === 'download')
    return extra === 'page' ? `${url}&view=page` : url
  }
  if (extra === 'download') return mediaUrl(draft.target.mediaId, draft.title)
  return `${mediaUrl(draft.target.mediaId)}${extra === 'page' ? '?view=page' : ''}`
}

/** The file's text, or null when it isn't text. */
async function loadText(draft: Draft, signal: AbortSignal): Promise<string | null> {
  if (draft.target.kind === 'workspace') {
    const file = await fetchFile(draft.agentId, draft.target.path, signal)
    return file.kind === 'text' ? file.content : null
  }
  const response = await fetch(address(draft), { credentials: 'same-origin', signal })
  if (!response.ok) throw new Error('Couldn’t load the file')
  return (response.headers.get('content-type') ?? '').startsWith('text/') ? response.text() : null
}

function Preview({ draft, kind, text }: { draft: Draft; kind: FileKind; text: string }) {
  if (kind === 'page')
    return (
      // An origin of its own, without scripts: it reaches neither Score nor the network (http/page-view.ts).
      <iframe
        className="bold-file-page"
        title={draft.title}
        src={address(draft, 'page')}
        sandbox=""
        referrerPolicy="no-referrer"
      />
    )
  if (kind === 'drawing')
    // As a picture an SVG runs no script and fetches nothing.
    return (
      <img
        className="bold-file-picture"
        src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`}
        alt={draft.title}
      />
    )
  if (kind === 'table') return <CsvTable text={text} />
  return (
    <Markdown
      text={text}
      workspace={{
        agentId: draft.agentId,
        agentIds: [draft.agentId],
        linkFor: (target, search) => agentFileLink(search, target),
      }}
    />
  )
}

/** Whether a file that is not read as text is in the agent's folder: a picture or a PDF. */
async function look(draft: Draft, signal: AbortSignal): Promise<null> {
  const response = await fetch(address(draft), {
    ...{ method: 'HEAD', credentials: 'same-origin', signal },
  })
  if (response.status === 404) throw new ApiError(404, 'not_found', 'Not found.')
  return null
}

/** A file an agent handed over, shown as what it is (RT.U1-11): page, picture, table, text or code. */
export function DraftFile({ draft, agent }: { draft: Draft; agent: AgentSummary | undefined }) {
  const kind = fileKind(draft.title)
  const [source, setSource] = useState(false)
  const [broken, setBroken] = useState(false)
  const reads = kind !== 'picture' && kind !== 'pdf'
  const file = useQuery({
    queryKey: ['bold', 'file-text', draft.id],
    enabled: reads || draft.target.kind === 'workspace',
    retry: false,
    // The agent can write the file again: look when it is opened again.
    staleTime: 0,
    gcTime: 0,
    queryFn: ({ signal }) => (reads ? loadText(draft, signal) : look(draft, signal)),
  })
  const text = file.data
  const shown = text && text.length > MAX_SHOWN ? text.slice(0, MAX_SHOWN) : text
  const preview = hasPreview(kind) && !source
  const gone = file.error instanceof ApiError && file.error.status === 404
  let body
  if (gone)
    body = (
      <p className="bold-file-note" role="alert">
        This file isn’t there. It may have been moved or deleted.
      </p>
    )
  else if (kind === 'pdf')
    body = <p className="bold-file-note">Score doesn’t show PDF files. Download it to read it.</p>
  else if (broken || file.isError)
    body = (
      <p className="bold-file-note" role="alert">
        Couldn’t load this file. It may have been moved or deleted.
      </p>
    )
  else if (kind === 'picture')
    body = (
      <img
        className="bold-file-picture"
        src={address(draft)}
        alt={draft.title}
        onError={() => setBroken(true)}
      />
    )
  else if (file.isPending)
    body = (
      <p className="bold-file-note" role="status">
        Loading…
      </p>
    )
  else if (shown == null)
    body = (
      <p className="bold-file-note">
        Score can’t show this kind of file. Download it to open it in another program.
      </p>
    )
  else if (shown === '') body = <p className="bold-file-note">This file is empty.</p>
  else if (preview) body = <Preview draft={draft} kind={kind} text={shown} />
  else
    body = (
      <CodeBlock
        code={readableText(draft.title, shown)}
        language={fileLanguage(draft.title)}
        bare
      />
    )
  return (
    <PanelFileFrame
      name={draft.title}
      tag={kind === 'page' && <span className="bold-file-chip">Sandboxed · no network</span>}
      tools={
        <>
          {hasPreview(kind) && typeof text === 'string' && (
            <div className="bold-file-faces" role="group" aria-label="How to show the file">
              <button type="button" aria-pressed={!source} onClick={() => setSource(false)}>
                Preview
              </button>
              <button type="button" aria-pressed={source} onClick={() => setSource(true)}>
                Source
              </button>
            </div>
          )}
          {text && <CopyButton text={text} />}
          <a className="btn sm" href={address(draft, 'download')} download={draft.title}>
            Download
          </a>
        </>
      }
      foot={
        <>
          <AgentName agent={agent} id={draft.agentId} />
          {draft.target.kind === 'workspace' && (
            <Link to={boldAgentWorkspaceLink(draft.agentId, draft.target.path)}>
              Open in the workspace
            </Link>
          )}
        </>
      }
    >
      <div className="bold-file" data-kind={kind} data-draft={draft.id}>
        {kind === 'page' && preview && text && hasScripts(text) && (
          <p className="bold-file-note">Scripts are off in previews.</p>
        )}
        {body}
        {text && text.length > MAX_SHOWN && (
          <p className="bold-file-note">Only the first 512 KB are shown.</p>
        )}
      </div>
    </PanelFileFrame>
  )
}
