import type { Message, RoomVersion, StreamEvent } from '@score/contract'
import { act, fireEvent, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { vi } from 'vitest'
import { Composer } from '../../routes/chat/Composer.tsx'
import { roomChatMessagesQuery } from '../room/chat-page-queries.ts'
import { RoomMessageStream } from '../room/RoomMessageStream.tsx'
import {
  agents,
  jsonResponse,
  makeMessage,
  mockFetch,
  renderInRoom,
} from '../room/room-test-utils.tsx'

// A chat with its message box below, against a server that keeps messages, takes them back and says so on the stream, as
// the real one does. Tests choose what goes wrong.

type Answer = Response | Error
export interface EditServer {
  items: Message[]
  versions: RoomVersion[]
  plan: { hiddenCount: number; blocked: string | null; agents: unknown[] }
  shares: Record<string, unknown>[]
  /** What the next rewind or post answers instead. `after: true`: it was done, and only the answer went wrong. */
  rewindFails: { answer: Answer; after?: boolean } | null
  postFails: { answer: Answer; after?: boolean } | null
  /** Holds each request of a kind until released. */
  hold: { plan: boolean; post: boolean }
  release(): Promise<void>
  bodies: Record<string, unknown>[]
  keys: string[]
  rewinds: { key: string | null; body: Record<string, unknown> }[]
  reopened: string[]
}

const at = (n: number) => new Date(Date.UTC(2026, 9, 24, 9, n)).toISOString()
export const says = (text: string): Message['parts'] => [{ kind: 'text', text }]
/** You, builder, you, builder, you: `mine-1`, `reply-1`, `mine-2`, `reply-2`, `mine-3`. */
export const conversation = (roomId = 'room-1'): Message[] =>
  [1, 2, 3].flatMap((n) => [
    makeMessage({
      id: `mine-${n}`,
      roomId,
      to: ['builder'],
      parts: says(`Ask ${n}`),
      createdAt: at(n * 2),
    }),
    ...(n < 3
      ? [
          makeMessage({
            id: `reply-${n}`,
            roomId,
            author: { kind: 'agent', agentId: 'builder' },
            parts: says(`Answer ${n}`),
            createdAt: at(n * 2 + 1),
          }),
        ]
      : []),
  ])
export const problem = (status: number, code: string, message: string, details?: unknown) =>
  jsonResponse({ error: { code, message, ...(details ? { details } : {}) } }, status)

function Chat() {
  const [roomId, setRoomId] = useState('room-1')
  return (
    <>
      <button type="button" onClick={() => setRoomId(roomId === 'room-1' ? 'room-2' : 'room-1')}>
        Other chat
      </button>
      <div className="stream">
        <RoomMessageStream
          key={roomId}
          roomId={roomId}
          jobs={[]}
          agents={agents}
          showDeleted={false}
          seek={null}
          onSeeked={() => undefined}
        />
      </div>
      {/* One box for both chats, as its own draft is not what these tests change chats for. */}
      <Composer
        roomId="room-1"
        roomName="Team"
        agents={agents}
        roomMode
        messagesKey={roomChatMessagesQuery('room-1', null, null).key}
      />
    </>
  )
}

export function openChat(items: Message[] = conversation()) {
  const held: (() => void)[] = []
  let seq = 1
  let made = 0
  const server: EditServer = {
    items: [...items],
    versions: [],
    plan: {
      hiddenCount: 1,
      blocked: null,
      agents: [{ agentId: 'builder', turns: 1, cannot: null }],
    },
    shares: [],
    rewindFails: null,
    postFails: null,
    hold: { plan: false, post: false },
    async release() {
      await act(async () => held.splice(0).forEach((go) => go()))
      await settle()
    },
    bodies: [],
    keys: [],
    rewinds: [],
    reopened: [],
  }
  const wait = () => new Promise<void>((go) => held.push(go))
  const emit = (type: string, data: unknown) =>
    view.emit({ type, data, seq: ++seq, ts: new Date().toISOString() } as StreamEvent)
  const hide = (message: Message) => {
    server.items = server.items.filter((item) => item !== message)
    emit('message.deleted', { roomId: message.roomId, messageId: message.id })
  }
  const takeBack = (id: string, mode: 'edit' | 'delete'): RoomVersion => {
    const prior = server.versions.find((item) => item.anchorId === id)
    if (prior) return prior
    const anchor = server.items.find((item) => item.id === id)!
    server.items.filter((item) => item.createdAt >= anchor.createdAt).forEach(hide)
    const version: RoomVersion = {
      id: `version-${id}`,
      roomId: anchor.roomId,
      anchorId: id,
      anchorCreatedAt: anchor.createdAt,
      mode,
      replacedBy: null,
      number: 1,
      count: 2,
      hiddenCount: 1,
      rewound: [],
      skipped: [],
      createdAt: at(50),
    }
    server.versions = [version, ...server.versions]
    emit('room.version.created', version)
    return version
  }
  const store = (roomId: string, body: Record<string, unknown>): Message => {
    const edits = typeof body.edits === 'string' ? body.edits : undefined
    const message = makeMessage({
      id: `new-${++made}`,
      roomId,
      to: (body.to as string[] | undefined) ?? [],
      parts: says(String(body.text)),
      createdAt: new Date(Date.UTC(2026, 9, 24, 10, 0, made)).toISOString(),
      ...(edits ? { edits } : {}),
    })
    if (edits) {
      const version = takeBack(edits, 'edit')
      server.versions = server.versions.map((item) =>
        item === version ? { ...item, replacedBy: message.id } : item,
      )
      emit('room.version.created', { ...version, replacedBy: message.id })
    }
    server.items = [...server.items, message]
    emit('message.created', message)
    return message
  }
  const fetchMock = mockFetch(async (raw, init) => {
    const url = new URL(raw, 'http://x')
    const path = url.pathname
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
    const key = new Headers(init.headers).get('Idempotency-Key')
    const [, , , roomId = '', kind, id = '', what] = path.split('/')
    const answer = (fails: { answer: Answer; after?: boolean }) => {
      if (fails.answer instanceof Error) throw fails.answer
      return fails.answer
    }
    if (path.startsWith('/api/rooms/') && kind === 'messages') {
      if (what === 'rewind-plan') {
        if (server.hold.plan) await wait()
        return jsonResponse(server.plan)
      }
      if (what === 'rewind') {
        server.rewinds.push({ key, body })
        const fails = server.rewindFails
        server.rewindFails = null
        if (fails && !fails.after) return answer(fails)
        const version = takeBack(id, body.mode as 'edit' | 'delete')
        return fails ? answer(fails) : jsonResponse({ version, rewound: [], skipped: [] })
      }
      if (init.method === 'POST') {
        server.bodies.push(body)
        server.keys.push(key ?? '')
        if (server.hold.post) await wait()
        const fails = server.postFails
        server.postFails = null
        if (fails && !fails.after) return answer(fails)
        const message = store(roomId, body)
        return fails
          ? answer(fails)
          : jsonResponse({ message, routedTo: ['builder'], command: null })
      }
      return jsonResponse({
        asOfSeq: seq,
        items: server.items.filter((item) => item.roomId === roomId).reverse(),
        nextCursor: null,
        jobId: null,
      })
    }
    if (kind === 'versions') return jsonResponse({ asOfSeq: seq, items: server.versions })
    if (kind === 'pins') return jsonResponse({ items: [] })
    if (kind === 'shares') return jsonResponse({ items: server.shares })
    if (path === '/api/commands') return jsonResponse({ items: [] })
    if (path.endsWith('/reopen')) {
      server.reopened.push(roomId)
      return problem(500, 'internal', 'No.')
    }
    return jsonResponse({ asOfSeq: seq, items: [], nextCursor: null })
  })
  vi.stubGlobal('fetch', fetchMock)
  const view = renderInRoom(<Chat />)
  return {
    server,
    view,
    /** Someone else removes a message and what followed, or edits it. */
    takeBack: (id: string) => act(async () => void takeBack(id, 'delete')),
    editElsewhere: (id: string, text: string) =>
      act(async () => void store('room-1', { text, edits: id, to: [] })),
    /** An agent writes. */
    arrives: (text: string, streaming = false) =>
      act(async () => {
        const message = makeMessage({
          id: `new-${++made}`,
          author: { kind: 'agent', agentId: 'builder' },
          parts: says(text),
          createdAt: new Date(Date.UTC(2026, 9, 24, 10, 0, made)).toISOString(),
          streaming,
        })
        server.items = [...server.items, message]
        emit('message.created', message)
      }),
    grows: (append: string) =>
      act(async () => {
        const last = server.items.findLast((item) => item.streaming)
        if (last) emit('message.delta', { roomId: last.roomId, messageId: last.id, append })
      }),
    refresh: () =>
      act(async () => {
        await view.queryClient.refetchQueries({ queryKey: ['bold', 'room-messages-all'] })
      }),
  }
}

export const settle = () => act(() => new Promise<void>((done) => setTimeout(done, 0)))
const row = (id: string) => document.querySelector<HTMLElement>(`[data-message-id="${id}"]`)
export const messageRow = (id: string) => row(id)!
export const editButton = (id: string) => row(id)?.querySelector<HTMLElement>('[data-edit-button]')
/** The text box of a message, when it is being edited. */
export const boxOf = (id: string) =>
  row(id)?.querySelector<HTMLTextAreaElement>('.bold-edit textarea') ?? null
export const composerBox = () =>
  screen.getByRole<HTMLTextAreaElement>('combobox', { name: 'Message Team' })
export const inEdit = (id: string) => within(row(id)!.querySelector<HTMLElement>('.bold-edit')!)
export const typeIn = (box: HTMLTextAreaElement, value: string) =>
  fireEvent.change(box, { target: { value } })
export async function press(scope: { getByRole: typeof screen.getByRole }, name: string) {
  fireEvent.click(scope.getByRole('button', { name }))
  await settle()
}
export async function beginEdit(id: string) {
  await screen.findAllByRole('article')
  fireEvent.click(editButton(id)!)
  await settle()
}
