import type { AgentSummary, Workbench } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'
import { LoadProblem } from '../components/LoadProblem.tsx'
import { refusedAnswer } from '../data/load-failure.ts'
import { CodeBlock } from '../routes/chat/CodeBlock.tsx'
import { Markdown } from '../routes/chat/Markdown.tsx'
import { CsvTable, mediaUrl } from '../routes/chat/DocumentPreview.tsx'
import { svgPicture } from '../routes/chat/diagrams.ts'
import { DrawingFrame, type Size } from '../routes/chat/DrawingFrame.tsx'
import { typedDownloadUrl, typedPageUrl } from '../routes/chat/typed-code.ts'
import { useIsOwnFile } from './chats/named-files.ts'
import { fetchFile, fileUrl } from '../routes/team/workspace-queries.ts'
import { PreviewWords, SaveAsApp } from './apps/SaveAsApp.tsx'
import { boldAgentWorkspaceLink } from './bold-links.ts'
import { AgentName } from './BoldWorkbenchAgentName.tsx'
import { codeLink } from './code/code-links.ts'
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

type Handed = Workbench['drafts'][number]
type Draft = Pick<Handed, 'id' | 'title' | 'at'> & {
  /** Null: the person's own message. */
  agentId: string | null
  target:
    | Handed['target']
    /** A code block of a message (RT.U1-21). */
    | {
        kind: 'typed'
        messageId: string
        block: number
        code: string
        /** The server has only its text: the picture was made here (decision 284). */
        isDiagram?: boolean
      }
}
const MAX_SHOWN = 512 * 1024

/** The file's address; `extra` is `download` (saved, not shown) or `page` (HTML in its sandbox, with its scripts). */
function address(draft: Draft, extra?: 'download' | 'page'): string {
  if (draft.target.kind === 'typed') {
    const { messageId, block, code, isDiagram } = draft.target
    if (isDiagram) return svgPicture(code)
    return extra === 'page' ? typedPageUrl(messageId, block) : typedDownloadUrl(messageId, block)
  }
  if (draft.target.kind === 'workspace') {
    const { path, folder } = draft.target
    const url = fileUrl(draft.agentId ?? '', path, extra === 'download', undefined, folder)
    return extra === 'page' ? `${url}&view=page&scripts=1` : url
  }
  if (extra === 'download') return mediaUrl(draft.target.mediaId, draft.title)
  return `${mediaUrl(draft.target.mediaId)}${extra === 'page' ? '?view=page&scripts=1' : ''}`
}

/** What is shown of the file: its text, or null when it isn't text; and which text of a folder's file it is. */
type Loaded = { text: string | null; etag: string | null }

async function loadText(draft: Draft, signal: AbortSignal): Promise<Loaded> {
  if (draft.target.kind === 'typed') return { text: draft.target.code, etag: null }
  if (draft.target.kind === 'workspace') {
    const { path, folder } = draft.target
    const file = await fetchFile(draft.agentId ?? '', path, signal, undefined, folder)
    return file.kind === 'text'
      ? { text: file.content, etag: file.etag }
      : { text: null, etag: null }
  }
  const response = await fetch(address(draft), { credentials: 'same-origin', signal })
  if (!response.ok) throw refusedAnswer(response)
  const isText = (response.headers.get('content-type') ?? '').startsWith('text/')
  return { text: isText ? await response.text() : null, etag: null }
}

/** As large as it is, once it is there. */
function DrawingFile({ run, svg, title }: { run: string; svg: string; title: string }) {
  const [size, setSize] = useState<Size | null>(null)
  return (
    <div
      className="bold-file-picture"
      data-drawing
      style={
        size
          ? { width: `min(100%, ${size.width}px)`, aspectRatio: `${size.width} / ${size.height}` }
          : undefined
      }
    >
      <DrawingFrame {...{ run, svg, title, onSize: setSize }} />
    </div>
  )
}

function Preview({ draft, kind, text }: { draft: Draft; kind: FileKind; text: string }) {
  if (kind === 'page')
    return (
      // An origin of its own: its scripts run, and reach neither Score nor the network (http/page-view.ts).
      <iframe
        className="bold-file-page"
        title={draft.title}
        src={address(draft, 'page')}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
      />
    )
  if (kind === 'drawing')
    return <DrawingFile key={text} run={`file:${draft.id}`} svg={text} title={draft.title} />
  if (kind === 'table') return <CsvTable text={text} />
  return (
    <Markdown
      text={text}
      workspace={{
        agentId: draft.agentId,
        agentIds: draft.agentId === null ? [] : [draft.agentId],
        ...(draft.target.kind === 'workspace' ? { folder: draft.target.folder } : {}),
        linkFor: (target, search) => agentFileLink(search, target),
      }}
    />
  )
}

/** Whether a file that is not read as text can be had: a picture or a PDF. A picture that fails doesn't say why. */
async function look(draft: Draft, signal: AbortSignal): Promise<Loaded> {
  const response = await fetch(address(draft), {
    ...{ method: 'HEAD', credentials: 'same-origin', signal },
  })
  if (!response.ok) throw refusedAnswer(response)
  return { text: null, etag: null }
}

/** A file an agent handed over, shown as what it is (RT.U1-11): page, picture, table, text or code. */
export function DraftFile({ draft, agent }: { draft: Draft; agent: AgentSummary | undefined }) {
  const kind = fileKind(draft.title)
  const [source, setSource] = useState(false)
  const [broken, setBroken] = useState(false)
  const [stopped, setStopped] = useState(false)
  const reads = kind !== 'picture' && kind !== 'pdf'
  const file = useQuery({
    queryKey: ['bold', 'file-text', draft.id],
    enabled: reads || broken || draft.target.kind === 'workspace',
    retry: false,
    // The agent can write the file again: look when it is opened again.
    staleTime: 0,
    gcTime: 0,
    queryFn: ({ signal }) => (reads ? loadText(draft, signal) : look(draft, signal)),
  })
  const { target, agentId } = draft
  const isOwn = useIsOwnFile(
    agentId,
    target.kind === 'workspace' ? target.path : null,
    target.kind === 'workspace' ? target.folder : undefined,
  )
  const text = file.data?.text
  const shown = text && text.length > MAX_SHOWN ? text.slice(0, MAX_SHOWN) : text
  const preview = hasPreview(kind) && !source
  const runs = kind === 'page' && preview && !!text && hasScripts(text)
  let body
  if (file.isError)
    body = <LoadProblem className="bold-file-note" error={file.error} what="this file" />
  else if (kind === 'pdf')
    body = <p className="bold-file-note">Score doesn’t show PDF files. Download it to read it.</p>
  else if (broken && !file.isPending)
    body = (
      <p className="bold-file-note" role="alert">
        Score can’t show this picture. Download it to open it in another program.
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
  else if (runs && stopped)
    body = (
      <p className="bold-file-note" role="status">
        The page is stopped.{' '}
        <button type="button" className="btn sm" onClick={() => setStopped(false)}>
          Start it again
        </button>
      </p>
    )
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
          {/* A page can compute for ever: taking its frame away ends it. */}
          {runs && !stopped && (
            <button type="button" className="btn sm" onClick={() => setStopped(true)}>
              Stop the page
            </button>
          )}
          {kind === 'page' && text && <SaveAsApp file={draft} etag={file.data!.etag} />}
          {text && <CopyButton text={text} />}
          <a className="btn sm" href={address(draft, 'download')} download={draft.title}>
            Download
          </a>
        </>
      }
      foot={
        <>
          {runs && <PreviewWords file={draft} />}
          {draft.agentId !== null && <AgentName agent={agent} id={draft.agentId} />}
          {draft.target.kind === 'typed' && <span>From a message in the chat</span>}
          {draft.target.kind === 'workspace' && draft.agentId !== null && isOwn && (
            <>
              <Link to={codeLink(`agent:${draft.agentId}`, draft.target.path)}>Open in Code</Link>
              <Link to={boldAgentWorkspaceLink(draft.agentId, draft.target.path)}>
                Open in the workspace
              </Link>
            </>
          )}
        </>
      }
    >
      <div className="bold-file" data-kind={kind} data-draft={draft.id}>
        {body}
        {text && text.length > MAX_SHOWN && (
          <p className="bold-file-note">Only the first 512 KB are shown.</p>
        )}
      </div>
    </PanelFileFrame>
  )
}
