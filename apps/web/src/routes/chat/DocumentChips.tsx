import type { MessagePart } from '@score/contract'
import { useState } from 'react'
import { Link, useInRouterContext, useLocation } from 'react-router'
import { fileKind } from '../../bold/file-kind.ts'
import { formatBytes } from '../knowledge/knowledge-files.ts'
import { DocumentDialog, mediaUrl } from './DocumentPreview.tsx'
import type { PanelLink } from './message-item-types.ts'
import { workspaceFileLink } from './workspace-link.ts'

function FileIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M4 1.8 H9.4 L12.6 5 V13.4 A0.8 0.8 0 0 1 11.8 14.2 H4 A0.8 0.8 0 0 1 3.2 13.4 V2.6 A0.8 0.8 0 0 1 4 1.8 Z M9.2 1.9 V5.2 H12.5"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** A file an agent handed over in the new shell: it opens in the panel, beside the conversation. */
function PanelChip({ link, name, detail }: { link: PanelLink; name: string; detail: string }) {
  const { search } = useLocation()
  return (
    <Link
      className="chat-file-chip"
      to={link.to(search)}
      aria-label={`Open ${name}`}
      data-files-row={link.row}
      onClick={link.opened}
    >
      <FileIcon />
      <span className="chat-file-chip-name">{name}</span>
      <span className="chat-file-chip-size">{detail}</span>
    </Link>
  )
}

/** The address opens the file that is open already. */
function isOpen(to: string, search: string): boolean {
  const [next, now] = [new URLSearchParams(to.split('?')[1]), new URLSearchParams(search)]
  return ['job', 'work', 'file'].every((name) => next.get(name) === now.get(name))
}

/** A page an agent handed over (the prototype's file card): the result itself, so it is more than a chip. */
function PageCard({ link, path, size }: { link: PanelLink; path: string; size?: number }) {
  const { search } = useLocation()
  const to = link.to(search)
  return (
    <Link
      className="chat-page-card"
      to={to}
      aria-label={`Open ${path}`}
      data-files-row={link.row}
      onClick={link.opened}
    >
      <span className="chat-page-mark" aria-hidden="true">
        HTML
      </span>
      <span className="chat-page-words">
        <b>{path.split('/').pop()}</b>
        <span className="chat-page-detail">
          <span className="chat-page-where">Opens on the right</span>
          {size !== undefined && <span>{formatBytes(size).replace('KB', 'kB')}</span>}
        </span>
      </span>
      <span className="chat-page-open" aria-hidden="true">
        {isOpen(to, search) ? 'Showing' : 'Open'}
      </span>
    </Link>
  )
}

/**
 * An attached document in a message: a PDF is a download link, anything else in a preview dialog. With `panelLink` it
 * opens in the panel instead.
 */
export function DocumentChip({
  part,
  panelLink,
}: {
  part: Extract<MessagePart, { kind: 'document' }>
  panelLink?: PanelLink | null | undefined
}) {
  const [open, setOpen] = useState(false)
  const label = (
    <>
      <FileIcon />
      <span className="chat-file-chip-name">{part.name}</span>
      <span className="chat-file-chip-size">{formatBytes(part.size)}</span>
    </>
  )
  if (panelLink && fileKind(part.name) === 'page')
    return <PageCard link={panelLink} path={part.name} size={part.size} />
  if (panelLink)
    return <PanelChip link={panelLink} name={part.name} detail={formatBytes(part.size)} />
  if (part.contentType === 'application/pdf')
    return (
      <a
        className="chat-file-chip"
        href={mediaUrl(part.mediaId, part.name)}
        aria-label={`Download ${part.name}`}
      >
        {label}
      </a>
    )
  return (
    <>
      <button
        type="button"
        className="chat-file-chip"
        aria-label={`Preview ${part.name}`}
        onClick={() => setOpen(true)}
      >
        {label}
      </button>
      {open && <DocumentDialog part={part} onClose={() => setOpen(false)} />}
    </>
  )
}

/** A reference to a workspace file (no copy was made): opens it in the agent's Workspace tab. */
export function WorkspaceChip({
  part,
  panelLink,
}: {
  part: Extract<MessagePart, { kind: 'workspace' }>
  panelLink?: PanelLink | null | undefined
}) {
  const inRouter = useInRouterContext()
  if (panelLink && fileKind(part.path) === 'page')
    return <PageCard link={panelLink} path={part.path} />
  if (panelLink) return <PanelChip link={panelLink} name={part.path} detail="workspace" />
  const to = workspaceFileLink(part.agentId, part.path)
  const body = (
    <>
      <FileIcon />
      <span className="chat-file-chip-name">{part.path}</span>
      <span className="chat-file-chip-size">workspace</span>
    </>
  )
  return inRouter ? (
    <Link className="chat-file-chip" to={to} aria-label={`Open ${part.path} in the workspace`}>
      {body}
    </Link>
  ) : (
    <a className="chat-file-chip" href={to} aria-label={`Open ${part.path} in the workspace`}>
      {body}
    </a>
  )
}
