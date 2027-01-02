import {
  TypedBlockAnswerSchema,
  typedBlocks,
  typedBlockTitle,
  type Message,
  type MessagePart,
  type TypedBlock,
} from '@score/contract'
import { queryOptions } from '@tanstack/react-query'
import { createContext, useMemo } from 'react'
import { apiFetch } from '../../data/api.ts'

// Code blocks of a message that can be shown as a page or saved as a file (RT.U1-21).

/** The message whose text is drawn: what its blocks are, by the count the server uses too. */
export type TypedPlace = {
  messageId: string
  jobId: string | null
  /** The agent that wrote it, in whose folder a block is saved; null for the person's own message. */
  agentId: string | null
  agentName: string
  /** An agent wrote it itself: what is whole is drawn at once (decision 284). Other people's words wait for a press. */
  isReply: boolean
  /** Null while the reply is still being written: the server has another text then. */
  blocks: readonly TypedBlock[] | null
}
export const TypedPlaceContext = createContext<TypedPlace | null>(null)

const FENCED = /```|~~~/
const hasFence = (part: MessagePart) => part.kind === 'text' && FENCED.test(part.text)

export function useTypedPlace(
  { id, jobId = null, author, parts, streaming }: Message,
  part: MessagePart,
  agentName: string,
): TypedPlace | null {
  const agentId = author.kind === 'agent' ? author.agentId : null
  const asked = hasFence(part)
  const isReply = agentId !== null && part.kind === 'text' && !part.strangers
  return useMemo(
    () =>
      asked
        ? {
            ...{ messageId: id, jobId, agentId, agentName, isReply },
            blocks: streaming ? null : typedBlocks(parts),
          }
        : null,
    [agentId, agentName, asked, id, isReply, jobId, parts, streaming],
  )
}

const pathOf = (messageId: string, block: number) =>
  `messages/${encodeURIComponent(messageId)}/blocks/${block}`
/** The page, for a sandboxed frame only (http/page-view.ts). */
export const typedPageUrl = (messageId: string, block: number) =>
  `/api/${pathOf(messageId, block)}?view=page&scripts=1`
export const typedDownloadUrl = (messageId: string, block: number) =>
  `/api/${pathOf(messageId, block)}?download=1`

/** The block as the server has it now. Asked each time one is opened: its message may be gone. */
export const typedBlockQuery = (messageId: string, block: number) =>
  queryOptions({
    queryKey: ['chat', 'typed-block', messageId, block],
    queryFn: async ({ signal }) =>
      TypedBlockAnswerSchema.parse(await apiFetch(pathOf(messageId, block), { signal })),
    ...{ staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: false },
  })

const ENDINGS: Record<string, string> = {
  ...{ html: 'html', htm: 'html', svg: 'svg', css: 'css', js: 'js', javascript: 'js' },
  ...{ json: 'json', csv: 'csv', md: 'md', markdown: 'md' },
}
/** The ending a block is saved under; null for a language that isn't offered. */
export function endingOf(language: string | null): string | null {
  const word = language?.toLowerCase() ?? ''
  return Object.hasOwn(ENDINGS, word) ? ENDINGS[word]! : null
}

const NAMES: Record<string, string> = {
  ...{ html: 'page', svg: 'drawing', css: 'styles', js: 'script' },
  ...{ json: 'data', csv: 'table', md: 'notes' },
}
/** A name to begin with: the title of a page or a drawing in plain letters, else what kind of file it is. */
export function fileNameFor(ending: string, code: string, title?: string): string {
  const kind = ending === 'html' ? 'page' : ending === 'svg' ? 'drawing' : null
  const plain = (title ?? (kind ? typedBlockTitle(kind, code) : ''))
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 60)
    .replace(/^-+|-+$/g, '')
  return `${plain || (NAMES[ending] ?? 'file')}.${ending}`
}
