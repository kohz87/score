import type {
  AgentSummary,
  BoardChangeRequest,
  BoardUndoRequest,
  StoredBoardChange,
} from '@score/contract'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { vi } from 'vitest'
import { createQueryClient, StreamContext } from '../../data/query-client.ts'
import { createStreamQueryRegistry, immediateFrameScheduler } from '../../data/resync.ts'
import { createStreamClient } from '../../data/stream.ts'
import { TestChats } from './bar/board-test-chats.ts'
import type { TestBoard } from './board-test-server.ts'
import { BoardsPage } from './BoardsPage.tsx'

// The page of boards on a scripted server, for the tests beside it.

class Source extends EventTarget {
  close() {}
}

export const agent = (id: string, color = '#19C39A'): AgentSummary => ({
  ...{ id, name: id, role: 'Works', style: { color, shape: 'drop' }, status: 'idle' },
  ...{ activity: null, model: null, served: true, engine: 'score' },
})

export interface Stage {
  /** Every batch of changes that was sent. */
  sent: BoardChangeRequest[][]
  undos: BoardUndoRequest[]
  posts: { path: string; body: unknown }[]
  /** No request gets through while it is true. */
  cut: boolean
  /** Events wait here instead of being told while it is true. */
  silent: boolean
  held: StoredBoardChange[]
  /** The list of agents, or that of boards, can't be read while it is named here. */
  broken: Set<string>
  /** The chats of the boards. */
  chats: TestChats
  tell(type: string, data: unknown): void
  unmount(): void
}

const SETTINGS = { hasToken: true, tokenCreatedAt: null, available: true, url: null, command: null }

export async function openBoards(
  boards: TestBoard[],
  {
    path = '/b/boards',
    drawers = ['designer'],
    agents = [agent('builder'), agent('designer', '#FF6B8A')],
    broken = new Set<string>(),
    chats = new TestChats(),
    waits = {},
  }: {
    path?: string
    drawers?: string[]
    agents?: AgentSummary[]
    broken?: Set<string>
    chats?: TestChats
    /** Requests to these paths are answered after this. */
    waits?: Record<string, Promise<void>>
  } = {},
): Promise<Stage> {
  const source = new Source()
  let seq = 0
  const stage: Stage = {
    ...{
      sent: [],
      undos: [],
      posts: [],
      cut: false,
      silent: false,
      held: [],
      broken,
      chats,
      unmount: () => {},
    },
    tell(type, data) {
      seq += 1
      const frame = { seq, ts: '2026-12-23T08:00:00.000Z', type, data }
      act(() => {
        source.dispatchEvent(
          new MessageEvent(type, { data: JSON.stringify(frame), lastEventId: String(seq) }),
        )
      })
    },
  }
  for (const board of boards)
    board.onChange = (change) => {
      if (stage.silent) stage.held.push(change)
      else stage.tell('board.changed', { boardId: board.id, changes: [change] })
    }
  chats.tell = stage.tell
  const missing = () =>
    Response.json({ error: { code: 'not_found', message: 'It was deleted.' } }, { status: 404 })
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const url = new URL(input, 'http://x')
    const method = init.method ?? 'GET'
    const body = init.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : null
    const [, , area, id, rest] = url.pathname.split('/')
    if (waits[url.pathname]) await waits[url.pathname]
    if (broken.has(url.pathname))
      return Response.json({ error: { code: 'unavailable', message: 'Not now.' } }, { status: 503 })
    // What is about a board itself is answered at once, as before there were chats.
    if (area !== 'boards' || rest === 'chats') {
      const ofChats = await chats.answer(
        ...([url, method, body, new Headers(init.headers).get('Idempotency-Key')] as const),
        (id) => boards.find((one) => one.id === id)?.name,
      )
      if (ofChats) return ofChats
    }
    if (area === 'boards') {
      if (stage.cut) throw new TypeError('Failed to fetch')
      const board = boards.find((one) => one.id === id)
      const summary = (one: TestBoard) => ({
        ...{ id: one.id, name: one.name, seq: one.copy.seq, items: one.copy.items.size },
      })
      if (!id && method === 'GET') return Response.json({ boards: boards.map(summary) })
      if (method !== 'GET' && rest === undefined)
        stage.posts.push({ path: `${method} ${url.pathname}`, body })
      if (!board) return missing()
      if (method === 'PATCH') {
        board.name = body!.name as string
        return Response.json(summary(board))
      }
      if (method === 'DELETE') {
        boards.splice(boards.indexOf(board), 1)
        return new Response(null, { status: 204 })
      }
      if (rest === 'changes' && method === 'POST') {
        const changes = body!.changes as BoardChangeRequest[]
        stage.sent.push(changes)
        return Response.json(board.send(changes))
      }
      if (rest === 'undo') {
        stage.undos.push(body as BoardUndoRequest)
        return Response.json(board.undo(body as BoardUndoRequest))
      }
      if (rest === 'changes')
        return Response.json(board.since(Number(url.searchParams.get('since'))))
      return Response.json(board.read())
    }
    if (url.pathname === '/api/agents') return Response.json({ asOfSeq: 0, items: agents })
    if (area === 'agents' && rest === 'mcp') {
      const on = drawers.includes(id!)
      return Response.json({
        ...{ agentId: id, enabled: on, writesEnabled: on, ...SETTINGS },
        ...{ postsThisHour: 0, postLimitPerHour: 30 },
      })
    }
    return missing()
  })
  const client = createStreamClient({
    EventSourceImpl: class {
      constructor() {
        return source
      }
    } as never,
  })
  const queryClient = createQueryClient()
  const queries = createStreamQueryRegistry(queryClient, client, immediateFrameScheduler)
  const { unmount } = render(
    <QueryClientProvider client={queryClient}>
      <StreamContext value={{ client, queries }}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/b/boards" element={<BoardsPage />} />
            <Route path="/b/boards/:boardId" element={<BoardsPage />} />
          </Routes>
        </MemoryRouter>
      </StreamContext>
    </QueryClientProvider>,
  )
  stage.unmount = unmount
  if (boards.length) await screen.findByRole('group', { name: 'Tools' })
  return stage
}

export const cardWith = (text: string): HTMLElement => {
  const found = [...document.querySelectorAll<HTMLElement>('[data-board-item]')].find((one) =>
    one.textContent?.includes(text),
  )
  if (!found) throw new Error(`No card says "${text}"`)
  return found
}
