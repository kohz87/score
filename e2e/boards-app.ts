import type { Page } from '@playwright/test'
import type {
  BoardChange,
  BoardChangeRequest,
  BoardNewItem,
  BoardUndoRequest,
  StoredBoardChange,
} from '../packages/contract/src/index.ts'
import { agentOf, TestBoard, testCard } from '../apps/web/src/bold/boards/board-test-server.ts'

// Scripted boards for the page of boards: what a test wants to happen on them happens at the moment it says.

export const card = (
  id: number,
  by: string,
  over: Partial<BoardNewItem>,
): { change: BoardChange; by: string } => ({
  change: {
    type: 'add',
    item: testCard({ id: `00000000-0000-4000-9000-${String(id).padStart(12, '0')}`, ...over }),
  },
  by,
})

/** The prototype's sample, in its order. */
export function releasePlan(): TestBoard {
  const board = new TestBoard('release-plan', 'Release 2.4 plan')
  const size = { w: 180, h: 80 }
  const cards = [
    card(1, 'designer', {
      ...{ x: 40, y: 40, w: 220, h: 300, kind: 'frame', colour: '#2a2f39', text: 'This week' },
    }),
    card(2, 'builder', { ...size, x: 60, y: 90, text: 'Draft notes' }),
    card(3, 'reviewer', { ...size, x: 60, y: 200, text: 'Review upgrade path' }),
    card(4, 'lead', {
      ...{ ...size, x: 340, y: 90, kind: 'box', colour: '#7c6cf2' },
      text: 'Push release/2.4 (asks you)',
    }),
    card(5, 'designer', {
      ...{ ...size, x: 340, y: 230, colour: '#9de3c6', text: 'Announce in #general' },
    }),
  ]
  for (const { change, by } of cards) board.act(change, agentOf(by))
  const ids = [...board.copy.items.keys()]
  for (const [from, to] of [
    [1, 2],
    [2, 3],
    [3, 4],
  ] as const)
    board.act(
      {
        ...{ type: 'connect', id: `00000000-0000-4000-9100-00000000000${from}` },
        ...{ from: ids[from]!, to: ids[to]! },
      },
      agentOf('designer'),
    )
  return board
}

export interface Scripted {
  /** Requests of changes, as they came. */
  sent: BoardChangeRequest[][]
  undos: BoardUndoRequest[]
  /** While true, no request about boards gets through. */
  cut: boolean
  asked: { path: string; body: unknown }[]
}

/** These boards behind `/api/boards`, and `board.changed` in the page's own stream. */
export async function serveBoards(
  page: Page,
  boards: TestBoard[],
  drawers: readonly string[] = ['designer'],
): Promise<Scripted> {
  const state: Scripted = { sent: [], undos: [], cut: false, asked: [] }
  await page.addInitScript(() => {
    const streams = new Set<EventSource>()
    const Native = window.EventSource
    window.EventSource = class extends Native {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init)
        streams.add(this)
      }
    }
    Object.assign(window, {
      tellBoards(type: string, data: unknown) {
        // Number 1 is under every number the page knows by then, so it stays where it is in the real stream.
        const frame = JSON.stringify({ seq: 1, ts: '2026-12-23T08:00:00.000Z', type, data })
        for (const one of streams)
          one.dispatchEvent(new MessageEvent(type, { data: frame, lastEventId: '1' }))
      },
    })
  })
  // A test may be over before its last event is told; the page is gone then, and nobody misses it.
  const tell = (type: string, data: unknown) =>
    page
      .evaluate(
        ([name, value]) =>
          (window as unknown as { tellBoards(type: string, data: unknown): void }).tellBoards(
            name as string,
            value,
          ),
        [type, data] as const,
      )
      .catch((error: unknown) => {
        if (!page.isClosed() && !/Test ended/.test(String(error))) throw error
      })
  for (const board of boards) {
    // One event for everything of one request, as the server tells it.
    let told: StoredBoardChange[] = []
    board.onChange = (change: StoredBoardChange) => {
      if (state.cut) return
      told.push(change)
      if (told.length > 1) return
      queueMicrotask(() => {
        void tell('board.changed', { boardId: board.id, changes: told })
        told = []
      })
    }
  }
  await page.route(/\/api\/boards(?:[/?]|$)/, async (route) => {
    if (state.cut) return route.abort()
    const request = route.request()
    const { pathname, searchParams } = new URL(request.url())
    const [, , , id, rest] = pathname.split('/')
    const board = boards.find((one) => one.id === id)
    const body = request.postDataJSON() as { changes?: BoardChangeRequest[]; name?: string } | null
    const summary = (one: TestBoard) => ({
      ...{ id: one.id, name: one.name, seq: one.copy.seq, items: one.copy.items.size },
    })
    if (!id && request.method() === 'POST') {
      const made = new TestBoard(`board-${boards.length + 1}`, body!.name)
      boards.push(made)
      return route.fulfill({ status: 201, json: summary(made) })
    }
    if (!id) return route.fulfill({ json: { boards: boards.map(summary) } })
    if (!board)
      return route.fulfill({
        status: 404,
        json: { error: { code: 'not_found', message: 'This board was deleted.' } },
      })
    if (request.method() === 'PATCH') {
      board.name = body!.name!
      return route.fulfill({ json: summary(board) })
    }
    if (request.method() === 'DELETE') {
      boards.splice(boards.indexOf(board), 1)
      return route.fulfill({ status: 204 })
    }
    if (rest === 'changes' && request.method() === 'POST') {
      state.sent.push(body!.changes!)
      return route.fulfill({ json: board.send(body!.changes!) })
    }
    if (rest === 'undo') {
      state.undos.push(request.postDataJSON() as BoardUndoRequest)
      return route.fulfill({ json: board.undo(state.undos.at(-1)!) })
    }
    if (rest === 'changes')
      return route.fulfill({ json: board.since(Number(searchParams.get('since'))) })
    return route.fulfill({ json: board.read() })
  })
  await page.route(/\/api\/agents\/[^/]+\/mcp$/, (route) => {
    const agentId = new URL(route.request().url()).pathname.split('/')[3]!
    const on = drawers.includes(agentId)
    return route.fulfill({
      json: {
        ...{ agentId, enabled: on, writesEnabled: on, hasToken: on, tokenCreatedAt: null },
        ...{ available: true, url: null, command: null, postsThisHour: 0, postLimitPerHour: 30 },
      },
    })
  })
  return state
}
