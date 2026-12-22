import type { Workbench } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { CodeBlock, Markdown } from '../routes/chat/Markdown.tsx'
import { CsvTable, mediaUrl } from '../routes/chat/DocumentPreview.tsx'
import { fetchFile, fileUrl } from '../routes/team/workspace-queries.ts'
import { fileKind, fileLanguage, hasPreview, readableText, type FileKind } from './file-kind.ts'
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
      // An origin of its own: the page's script runs, and reaches neither Score nor the network (http/page-view.ts).
      <iframe
        className="bold-file-page"
        title={draft.title}
        src={address(draft, 'page')}
        sandbox="allow-scripts"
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
  return <Markdown text={text} workspace={{ agentId: draft.agentId, agentIds: [draft.agentId] }} />
}

/** A file an agent handed over, shown as what it is (RT.U1-11): page, picture, table, text or code. */
export function FileBody({ draft }: { draft: Draft }) {
  const kind = fileKind(draft.title)
  const [source, setSource] = useState(false)
  const [broken, setBroken] = useState(false)
  const reads = kind !== 'picture' && kind !== 'pdf'
  const file = useQuery({
    queryKey: ['bold', 'file-text', draft.id],
    enabled: reads,
    retry: false,
    // The agent can write the file again: look when it is opened again.
    staleTime: 0,
    gcTime: 0,
    queryFn: ({ signal }) => loadText(draft, signal),
  })
  const text = file.data
  const shown = text && text.length > MAX_SHOWN ? text.slice(0, MAX_SHOWN) : text
  const preview = hasPreview(kind) && !source
  let body
  if (kind === 'pdf')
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
      <CodeBlock code={readableText(draft.title, shown)} language={fileLanguage(draft.title)} />
    )
  return (
    <div className="bold-file" data-kind={kind}>
      <div className="bold-file-bar">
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
        <a className="btn sm" href={address(draft, 'download')} download={draft.title}>
          Download
        </a>
      </div>
      {body}
      {text && text.length > MAX_SHOWN && (
        <p className="bold-file-note">Only the first 512 KB are shown.</p>
      )}
    </div>
  )
}
