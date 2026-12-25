import type { Room } from '@score/contract'
import { QueryClientProvider } from '@tanstack/react-query'
import { EditorView } from '@codemirror/view'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useLayoutEffect } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { vi } from 'vitest'
import { createQueryClient, StreamContext } from '../../data/query-client.ts'
import { createStreamQueryRegistry, immediateFrameScheduler } from '../../data/resync.ts'
import { createStreamClient } from '../../data/stream.ts'
import { TestChats } from '../boards/bar/board-test-chats.ts'
import { agent } from '../boards/boards-test-helpers.tsx'
import { remember } from './code-links.ts'
import type { TestCode } from './code-test-server.ts'
import { CodePage } from './CodePage.tsx'

// The page of Code on a scripted server, for the tests beside it.

/** jsdom lays nothing out, and the editor measures its text. */
export function measureNothing() {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList
  Range.prototype.getBoundingClientRect = () => new DOMRect()
}

function directWith(chats: TestChats, agentId: string): Room {
  const id = `direct-${agentId}`
  const known = chats.rooms.find((room) => room.id === id)
  if (known) return known
  const room: Room = {
    ...{ id, name: agentId, kind: 'direct', leadAgentId: agentId, members: [agentId] },
    ...{ unread: 0, activeAgents: [], channels: [] },
  }
  chats.rooms.push(room)
  return room
}

function OtherPage({ onShown }: { onShown: (() => void) | undefined }) {
  useLayoutEffect(() => onShown?.(), [onShown])
  return <p>Another page</p>
}

class Source extends EventTarget {
  close() {}
}

export function openCode(
  code: TestCode,
  path = '/b/code',
  {
    chats = new TestChats(),
    /** What was shown last in the side; null: as this device remembers it. */
    part = 'git',
    onLeft,
  }: {
    chats?: TestChats
    part?: 'agent' | 'git' | 'review' | null
    /** In the very step in which another page is there: before React ends the ordinary effects of the one that was left. */
    onLeft?: () => void
  } = {},
) {
  measureNothing()
  if (part) remember('part', part)
  // jsdom doesn't open a dialog.
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
  }
  const source = new Source()
  const agents = [agent('builder'), agent('reviewer', '#FFB61E'), agent('designer', '#FF6B8A')]
  /** Answers of these addresses wait until they are let go. */
  const held = new Map<string, Promise<void>>()
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const url = new URL(input, 'http://x')
    const method = init.method ?? 'GET'
    if (url.pathname.startsWith('/api/code/')) {
      const key = new Headers(init.headers).get('idempotency-key')
      const { status, json, text, headers } = code.answer(method, url, (init.body as string) ?? null, key) // prettier-ignore
      for (const [part, wait] of held) if (`${method} ${input}`.includes(part)) await wait
      return text === undefined
        ? Response.json(json, { status })
        : new Response(text, { status, headers: headers ?? {} })
    }
    if (url.pathname === '/api/agents') return Response.json({ asOfSeq: 0, items: agents })
    if (url.pathname === '/api/workspaces')
      return Response.json({
        workspaces: code.folders.flatMap(({ about }) =>
          about.ref.startsWith('project:')
            ? [
                {
                  ...{ id: about.ref.slice(8), name: about.name, path: about.root ?? '/gone' },
                  ...{ agentIds: ['builder', 'reviewer'], roomIds: [] },
                },
              ]
            : [],
        ),
      })
    if (url.pathname.endsWith('/direct'))
      return Response.json({
        ...{ asOfSeq: 0, chats: [], room: directWith(chats, url.pathname.split('/')[3]!) },
      })
    const body = init.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : null
    const key = new Headers(init.headers).get('Idempotency-Key')
    const ofChats = await chats.answer(url, method, body, key, () => undefined)
    if (ofChats) return ofChats
    return Response.json({ error: { code: 'not_found', message: 'No.' } }, { status: 404 })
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
  const router = createMemoryRouter(
    [
      { path: '/b/code', Component: CodePage },
      { path: '/b/code/:ref', Component: CodePage },
      { path: '*', element: <OtherPage onShown={onLeft} /> },
    ],
    { initialEntries: [path] },
  )
  const view = render(
    <QueryClientProvider client={queryClient}>
      <StreamContext value={{ client, queries }}>
        <RouterProvider router={router} />
      </StreamContext>
    </QueryClientProvider>,
  )
  let seq = 0
  function tell(type: string, data: unknown) {
    seq += 1
    const frame = { seq, ts: '2026-12-23T08:00:00.000Z', type, data }
    act(() => {
      source.dispatchEvent(
        new MessageEvent(type, { data: JSON.stringify(frame), lastEventId: String(seq) }),
      )
    })
  }
  chats.tell = tell
  return {
    ...view,
    router,
    chats,
    tell,
    /** Holds the answers of an address back; the answer lets them go. */
    hold(part: string): () => void {
      let free = () => {}
      held.set(part, new Promise((resolve) => (free = resolve)))
      return () => {
        held.delete(part)
        free()
      }
    },
  }
}

export const editor = (): EditorView =>
  EditorView.findFromDOM(document.querySelector<HTMLElement>('.cm-editor')!)!
export const shownText = () => editor().state.doc.toString()
export function typeAll(text: string) {
  act(() =>
    editor().dispatch({ changes: { from: 0, to: editor().state.doc.length, insert: text } }),
  )
}
/** Presses the folders down to the file, then the file. */
export async function openFile(path: string) {
  const parts = path.split('/')
  for (let at = 1; at <= parts.length; at++) {
    const row = await screen.findByRole('treeitem', {
      name: new RegExp(`^${parts[at - 1]!.replaceAll('.', '\\.')}(,|$)`),
    })
    if (at === parts.length || row.getAttribute('aria-expanded') === 'false') fireEvent.click(row)
  }
  await screen.findByLabelText(`Text of ${path}`, {}, { timeout: 10_000 })
}
