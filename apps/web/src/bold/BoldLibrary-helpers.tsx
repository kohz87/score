import type {
  AgentMemory,
  AgentSummary,
  KnowledgeNote,
  KnowledgeNoteSummary,
  MemoryFolder,
} from '@score/contract'
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, vi } from 'vitest'
import { createQueryClient, StreamContext } from '../data/query-client.ts'
import { createStreamQueryRegistry } from '../data/resync.ts'
import type { StreamClient } from '../data/stream.ts'
import { BoldLibrary } from './BoldLibrary.tsx'

export class HeldUpload {
  static last: HeldUpload
  upload: { onprogress: ((event: ProgressEvent) => void) | null } = { onprogress: null }
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  status = 200
  responseText = ''
  responseType = ''
  url = ''
  constructor() {
    HeldUpload.last = this
  }
  open(_method: string, url: string) {
    this.url = url
  }
  setRequestHeader() {}
  send() {}
}

const reviewer: AgentSummary = {
  id: 'reviewer',
  name: 'reviewer',
  role: 'Reviews changes',
  style: { color: '#FFB61E', shape: 'diamond' },
  status: 'idle',
  activity: null,
  model: { id: 'fake-model', label: 'Demo model' },
  served: true,
}

export const notes: KnowledgeNoteSummary[] = [
  {
    path: 'Decisions/Event cursors.md',
    title: 'Event cursors',
    mtime: '2026-10-24T09:00:00Z',
    lastAuthor: { agentId: 'reviewer' },
    tags: ['stream'],
    access: 'edit',
  },
  {
    path: 'Decisions/Source.md',
    title: 'Source',
    mtime: '2026-10-24T08:00:00Z',
    lastAuthor: 'you',
    tags: ['stream', 'plan'],
    access: 'read',
  },
]

function note(path: string): KnowledgeNote {
  const listed = libraryState.entries.find((item) => item.path === path)
  return {
    path,
    title: path === notes[0]!.path ? 'Event cursors' : 'Source',
    frontmatter: { status: 'draft' },
    body:
      path === notes[0]!.path
        ? '# Event cursors\n\nPage by cursor.\n'
        : '# Source\n\nSee [[Event cursors]].\n',
    etag: `etag-${path}`,
    mtime: '2026-10-24T09:00:00Z',
    links:
      path === notes[1]!.path
        ? [{ target: 'Event cursors', path: notes[0]!.path }]
        : [{ target: 'Missing', path: null }],
    backlinks: path === notes[0]!.path ? [{ path: notes[1]!.path, title: 'Source' }] : [],
    lastAuthor: listed?.lastAuthor ?? null,
    versioned: true,
    history: 'unchanged',
    tags: listed?.tags ?? [],
    access: listed?.access ?? 'edit',
  }
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

type LibraryState = {
  treeError: boolean
  entries: KnowledgeNoteSummary[]
  folders: string[]
  /** Whose folder each folder of Memory is. */
  memory: MemoryFolder[]
  /** What the reviewer remembers. */
  remembers: AgentMemory | null
  /** Answers a call to a route of memory. */
  answer: ((path: string, body: unknown) => Response | null) | null
  history: unknown[]
  searchItems: Array<Record<string, unknown>>
  /** Answers of the chat search, by the words asked for. */
  messageHits: Record<string, unknown[]>
  client: ReturnType<typeof createQueryClient> | null
}

export const libraryState: LibraryState = {
  treeError: false,
  entries: notes,
  folders: ['Decisions'],
  memory: [],
  remembers: null,
  answer: null,
  history: [],
  searchItems: [],
  messageHits: {},
  client: null,
}

const change = (path: string, to: Partial<KnowledgeNoteSummary>) => {
  libraryState.entries = libraryState.entries.map((item) =>
    item.path === path ? { ...item, ...to } : item,
  )
}

/** The folder Decisions after its delete: one of its notes couldn't go. */
function emptied() {
  const [gone, stays] = notes
  change(gone!.path, { path: 'Inbox/Event cursors.md' })
  libraryState.folders = ['Decisions', 'Inbox']
  return {
    inbox: 'Inbox',
    moved: [{ from: gone!.path, to: 'Inbox/Event cursors.md' }],
    updatedNotes: 0,
    skipped: [],
    leftBehind: [{ path: stays!.path, reason: 'it is being written' }],
  }
}

function respond(input: string, init: RequestInit = {}): Response {
  const url = new URL(input, 'http://score.test')
  const path = url.pathname
  const method = (init.method ?? 'GET').toUpperCase()
  if (path === '/api/knowledge')
    return json({
      vault: '/vault',
      notes: libraryState.entries.length,
      gitAvailable: true,
      agentAccess: true,
      memoryNotes: true,
      documents: 0,
      documentBytes: 0,
      moveIssue: null,
    })
  if (path === '/api/knowledge/tree') {
    if (libraryState.treeError) return json({ error: { code: 'failed', message: 'no' } }, 500)
    return json({
      folders: libraryState.folders,
      notes: libraryState.entries,
      documents: [],
      memory: libraryState.memory,
    })
  }
  if (path.includes('/memory')) {
    const body = init.body ? (JSON.parse(String(init.body)) as unknown) : null
    const answered = libraryState.answer?.(path, body)
    if (answered) return answered
    if (libraryState.remembers && path.endsWith('/reviewer/memory-folder'))
      return json(libraryState.remembers)
  }
  if (path === '/api/knowledge/search') return json({ items: libraryState.searchItems })
  if (path === '/api/search/messages')
    return json({ items: libraryState.messageHits[url.searchParams.get('q') ?? ''] ?? [] })
  if (path.startsWith('/api/knowledge/notes/')) {
    if (method === 'DELETE') return new Response(null, { status: 204 })
    const rest = decodeURIComponent(path.slice('/api/knowledge/notes/'.length))
    if (rest.endsWith('/history')) return json({ items: libraryState.history })
    const found = libraryState.entries.find((item) => item.path === rest)
    if (!found) return json({ error: { code: 'not_found', message: 'gone' } }, 404)
    return json(note(rest))
  }
  if (path === '/api/knowledge/folders/move') {
    const body = JSON.parse(String(init.body)) as { to: string }
    return json({ path: body.to, moved: 2, updatedNotes: 1, skipped: [], leftBehind: [] })
  }
  if (path.startsWith('/api/knowledge/folders/') && method === 'DELETE') return json(emptied())
  if (path === '/api/knowledge/move') {
    const { from, to } = JSON.parse(String(init.body)) as { from: string; to: string }
    change(from, { path: to })
    return json({ path: to, updatedNotes: 1, skipped: [] })
  }
  if (path === '/api/knowledge/tags') {
    const body = JSON.parse(String(init.body)) as {
      path: string
      add?: string[]
      remove?: string[]
    }
    const had = libraryState.entries.find((item) => item.path === body.path)?.tags ?? []
    const tags = [...had, ...(body.add ?? [])].filter((tag) => !body.remove?.includes(tag))
    change(body.path, { tags })
    return json({ path: body.path, tags, etag: 'tagged', history: 'committed' })
  }
  if (path === '/api/knowledge/access') {
    const body = JSON.parse(String(init.body)) as Pick<KnowledgeNoteSummary, 'path' | 'access'>
    change(body.path, { access: body.access })
    return json(body)
  }
  if (path === '/api/agents') return json({ asOfSeq: 0, items: [reviewer] })
  return json({ error: { code: 'not_found', message: 'no' } }, 404)
}

let router: ReturnType<typeof createMemoryRouter>
let queries: ReturnType<typeof createStreamQueryRegistry> | undefined

export function mount(openPath: string | null = null) {
  const queryClient = createQueryClient()
  libraryState.client = queryClient
  queryClient.setDefaultOptions({ queries: { retry: false } })
  const stream = {
    subscribe: () => () => undefined,
    onControl: () => () => undefined,
  } as unknown as StreamClient
  queries = createStreamQueryRegistry(queryClient, stream)
  router = createMemoryRouter([
    { path: '/', element: <BoldLibrary agents={[reviewer]} openPath={openPath} /> },
  ])
  render(
    <QueryClientProvider client={queryClient}>
      <StreamContext value={{ client: stream, queries }}>
        <RouterProvider router={router} />
      </StreamContext>
    </QueryClientProvider>,
  )
}

/** The row of the tree with that name. */
export const treeRow = (name: string | RegExp) => screen.findByRole('treeitem', { name })

export const phone = () =>
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('max-width'),
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }))

/** Gives the page a width (jsdom has no layout); without it the page is as narrow as a phone. */
export const pageWidth = (width: number) =>
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly changed: (entries: unknown[]) => void) {}
      observe(element: Element) {
        if (element.classList.contains('bold-library')) this.changed([{ contentRect: { width } }])
      }
      unobserve() {}
      disconnect() {}
    },
  )

beforeEach(() => {
  libraryState.treeError = false
  libraryState.entries = notes
  libraryState.searchItems = []
  libraryState.memory = []
  libraryState.history = []
  libraryState.remembers = null
  libraryState.answer = null
  libraryState.messageHits = {}
  libraryState.folders = ['Decisions']
  sessionStorage.clear()
  localStorage.clear()
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string | URL | Request, init?: RequestInit) =>
      Promise.resolve(respond(String(input), init)),
    ),
  )
})

afterEach(() => {
  cleanup()
  router?.dispose()
  queries?.dispose()
  vi.unstubAllGlobals()
})
