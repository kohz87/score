import { Children, isValidElement, useEffect, useMemo, useState, type ReactNode } from 'react'
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown'
import { useInRouterContext } from 'react-router'
import remarkGfm from 'remark-gfm'
import { normalizeBullets } from './bullets.ts'
import { ChatCodeBlock } from './ChatCodeBlock.tsx'
import { ChatPicture, PictureContext } from './ChatPicture.tsx'
import { FileLink, NamedFile } from './FileLink.tsx'
import { FILE_NAME_TAG, rehypeFileNames } from './markdown-files.ts'
import {
  remarkInlinePictures,
  remarkSpacedPictures,
  withoutHalfPicture,
  type PicturePlace,
} from './markdown-pictures.ts'
import { InLinkContext, useRoomFiles } from './message-files.ts'
import { namedFile } from './named-file.ts'
import { normalizeTables } from './tables.ts'
import { rehypeCode } from './markdown-code.ts'
import { rehypeDirection } from './markdown-direction.ts'
import type { BlockPlace } from './use-code-fold.ts'
import { isWorkspaceHref, parseWorkspaceLink, type WorkspaceTarget } from './workspace-link.ts'

/** Shows `text` at most once per animation frame while it streams, so a fast reply does not re-parse on every chunk. */
export function useFrameText(text: string, streaming: boolean): string {
  const [shown, setShown] = useState(text)
  useEffect(() => {
    if (!streaming) return
    const frame = requestAnimationFrame(() => setShown(text))
    return () => cancelAnimationFrame(frame)
  }, [text, streaming])
  return streaming ? shown : text
}

function codeOf(children: ReactNode): { text: string; language: string | null } | null {
  const child = Children.toArray(children)[0]
  if (!isValidElement<{ className?: string; children?: ReactNode }>(child)) return null
  const raw = child.props.children
  const text = (typeof raw === 'string' ? raw : Children.toArray(raw).join('')).replace(/\n$/, '')
  const language = /language-([\w+#.-]+)/.exec(child.props.className ?? '')?.[1] ?? null
  return { text, language }
}

/** What `rehypeCode` wrote on the block. */
const placeOf = (props: Record<string, unknown>): BlockPlace => ({
  n: props['data-block'] as string | undefined,
  writing: props['data-writing'] !== undefined,
})

/** Where `workspace://` links point: the agent whose files they are (usually the author) and the agents Score knows. */
export type WorkspaceLinkContext = {
  agentId: string | null
  agentIds: readonly string[]
  /** Where that agent worked when it wrote this, when that may be another folder than its own (`WorkFolderSchema`). */
  folder?: string | undefined
  /** The bold room opens files in its panel, from the address the person is at; the classic screens keep the Workspace tab. */
  linkFor?: (target: WorkspaceTarget & { folder?: string | undefined }, search: string) => string
  /** The bold room refreshes a stale Results read before the link opens the file. */
  prepare?: (target: WorkspaceTarget) => Promise<void>
}

/** A name in plain words. */
function FileName({ children }: { children?: ReactNode }) {
  return typeof children === 'string' ? <NamedFile text={children}>{children}</NamedFile> : children
}

/** The path a link without a scheme leads to, when it names a file: models write `[the page](/workspace/page.html)`. */
function linkedFile(href: string): string | null {
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/|[?#])/i.test(href)) return null
  try {
    return namedFile(decodeURIComponent(href.replace(/[?#].*$/, '')))
  } catch {
    return null
  }
}

const baseComponents: Components = {
  // The element of `rehypeFileNames`, which HTML doesn't know.
  ...({ [FILE_NAME_TAG]: FileName } as Components),
  // A remote picture would be fetched without the person asking; only the agent's own files are drawn.
  img: ({ src, alt, ...rest }) => (
    <ChatPicture src={src} alt={alt} isInline={'data-inline' in rest} />
  ),
  code: ({ children }) => <InlineCode>{children}</InlineCode>,
  pre: ({ children, ...rest }) => {
    const block = codeOf(children)
    return block ? (
      <ChatCodeBlock
        code={block.text}
        language={block.language}
        place={placeOf(rest as Record<string, unknown>)}
      />
    ) : (
      <pre>{children}</pre>
    )
  },
  table: ({ children }) => (
    <div className="chat-md-table" tabIndex={0} role="region" aria-label="Table">
      <table>{children}</table>
    </div>
  ),
}

/** A footnote's mark and its way back: they stay in this message (two messages can hold the same ids). */
function NoteLink({
  id,
  to,
  label,
  children,
}: {
  id: string | undefined
  to: string
  label: string | undefined
  children: ReactNode
}) {
  return (
    <a
      id={id}
      href={`#${to}`}
      aria-label={label}
      onClick={(event) => {
        event.preventDefault()
        const text = event.currentTarget.closest('.chat-md')
        const target = [...(text?.querySelectorAll<HTMLElement>('[id]') ?? [])].find(
          (element) => element.id === to,
        )
        target?.scrollIntoView?.({ block: 'nearest' })
        const mark = target?.matches('a') ? target : target?.querySelector<HTMLElement>('a')
        mark?.focus()
      }}
    >
      {children}
    </a>
  )
}

/** Code in a line of text: a file's name opens the file. */
function InlineCode({ children }: { children?: ReactNode }) {
  const text = typeof children === 'string' ? children : null
  return <code>{text === null ? children : <NamedFile text={text}>{children}</NamedFile>}</code>
}

/**
 * Chat text as Markdown (PLAN 5.25). react-markdown renders to React elements and drops raw HTML by default; there is no
 * rehype-raw here and there must never be one: a reply is untrusted text.
 */
export function Markdown({
  text,
  streaming = false,
  workspace,
  pictures,
}: {
  text: string
  streaming?: boolean
  workspace?: WorkspaceLinkContext
  /** Set for a text that an agent wrote as its reply: a picture named by its path alone is in that folder. */
  pictures?: PicturePlace | undefined
}) {
  const shown = useFrameText(text, streaming)
  const inRouter = useInRouterContext()
  const inRoom = useRoomFiles() !== null
  const agentId = workspace?.agentId ?? null
  const agentIds = workspace?.agentIds
  const linkFor = workspace?.linkFor
  const folder = workspace?.folder
  const prepare = workspace?.prepare
  const components = useMemo<Components>(
    () => ({
      ...baseComponents,
      a: ({ href, children, id, 'aria-label': label }) => {
        // The address was refused (`javascript:` and the like): the words stay, nothing to press.
        if (!href) return <span>{children}</span>
        if (href.startsWith('#'))
          return (
            <NoteLink id={id} to={href.slice(1)} label={label}>
              {children}
            </NoteLink>
          )
        if (isWorkspaceHref(href)) {
          const target = parseWorkspaceLink(href, agentId, agentIds ?? [])
          // No agent to open it in: keep the words, drop the link.
          if (!target || !inRouter)
            return target ? (
              <a href={target.to}>{children}</a>
            ) : (
              <span title="This link points into a workspace, but no agent is known for it">
                {children}
              </span>
            )
          return (
            <FileLink
              row={`chip:link:${target.agentId}/${target.path}`}
              addressFrom={(search) =>
                linkFor?.(target.agentId === agentId ? { ...target, folder } : target, search) ??
                target.to
              }
              prepare={prepare && (() => prepare(target))}
            >
              {children}
            </FileLink>
          )
        }
        // Such an address leads nowhere in a browser: the file opens, or the words stay.
        const file = inRoom ? linkedFile(href) : null
        if (file !== null) return <NamedFile text={file}>{children}</NamedFile>
        return (
          <a href={href} target="_blank" rel="noopener noreferrer">
            <InLinkContext value={true}>{children}</InLinkContext>
          </a>
        )
      },
    }),
    [agentId, agentIds, folder, inRoom, inRouter, linkFor, prepare],
  )
  return (
    <div className="chat-text chat-md">
      <PictureContext value={{ workspace, place: pictures, streaming }}>
        <ReactMarkdown
          remarkPlugins={[remarkGfm, remarkSpacedPictures, remarkInlinePictures]}
          rehypePlugins={[rehypeDirection, rehypeFileNames, [rehypeCode, { streaming }]]}
          components={components}
          // `workspace:` is ours (it only ever becomes an in-app link); every other scheme keeps the default filter. The address of a
          // picture reaches no element: `ChatPicture` reads it.
          urlTransform={(url, _key, { tagName }) =>
            isWorkspaceHref(url) || tagName === 'img' ? url : defaultUrlTransform(url)
          }
        >
          {
            // While a reply streams, its last row is often half written: tables are found once it is complete.
            streaming
              ? withoutHalfPicture(normalizeBullets(shown))
              : normalizeTables(normalizeBullets(shown))
          }
        </ReactMarkdown>
      </PictureContext>
    </div>
  )
}
