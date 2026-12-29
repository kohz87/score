import { cleanup, waitFor } from '@testing-library/react'
import type { AgentSummary } from '@score/contract'
import { expect, test, vi } from 'vitest'
import { shellFetch } from '../BoldShell-fetch.ts'
import { agents, open, shellState } from '../BoldShell-helpers.tsx'

// NEW LW-s-27: every chat had requests of its own on each page, and the open chat's messages waited behind them.
const room = (id: string, over: object = {}) => ({
  id,
  name: id,
  kind: 'room',
  leadAgentId: null,
  members: ['builder'],
  unread: 0,
  activeAgents: [],
  channels: [],
  role: 'room',
  routing: 'exchanges',
  archived: false,
  ...over,
})

/** The shell with this many group chats and as many one-to-ones; `held` paths are never answered. */
function load(path: string, many: number, held: string[] = []) {
  const each = Array.from({ length: many }, (_, n) => n)
  shellState.extraAgents = each.map((n): AgentSummary => ({
    ...agents[1]!,
    id: `helper-${n}`,
    name: `helper-${n}`,
  }))
  const rooms = each.map((n) => room(`room-${n}`))
  const directs = each.map((n) =>
    room(`dm-${n}`, {
      kind: 'direct',
      role: 'direct',
      leadAgentId: `helper-${n}`,
      members: [`helper-${n}`],
    }),
  )
  const asked: string[] = []
  vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
    const { pathname } = new URL(String(input), 'http://x')
    asked.push(pathname)
    const reply = (body: object) => Promise.resolve(Response.json({ asOfSeq: 1, ...body }))
    if (held.includes(pathname)) return new Promise<Response>(() => undefined)
    if (pathname === '/api/rooms') return reply({ rooms, directs, projects: [] })
    if (pathname === '/api/jobs')
      return reply({ rooms: [...rooms, ...directs].map(({ id }) => id), items: [] })
    if (pathname === '/api/rooms/room-0')
      return reply({ room: rooms[0], filesInPlay: [], learned: [] })
    if (pathname === '/api/agents/helper-0/direct') return reply({ room: directs[0], chats: [] })
    if (pathname.endsWith('/messages'))
      return reply({ items: [], nextCursor: null, jobId: null, blocked: null })
    return shellFetch(input)
  })
  open(path)
  return asked
}

/** What a page has asked for once it asks for nothing new any more. */
async function settled(asked: string[], messages: string) {
  await waitFor(() => expect(asked).toContain(messages), { timeout: 5000 })
  await waitFor(
    async () => {
      const before = asked.length
      await new Promise((resolve) => setTimeout(resolve, 150))
      expect(asked.length).toBe(before)
    },
    { timeout: 5000 },
  )
  return [...asked].sort()
}

for (const [name, path, messages] of [
  ['a group chat', '/b?room=room-0', '/api/rooms/room-0/messages'],
  ['a one-to-one', '/b?with=helper-0', '/api/rooms/dm-0/messages'],
] as const) {
  test(`opening ${name} asks for as much with 40 chats of each kind as with 2`, async () => {
    const few = await settled(load(path, 2), messages)
    cleanup()
    const many = await settled(load(path, 40), messages)
    expect(many).toEqual(few)
  })
}

test('the messages of a chat are asked for while the chat itself is still being read', async () => {
  const asked = load('/b?room=room-0', 2, ['/api/rooms/room-0', '/api/jobs', '/api/rooms'])
  await waitFor(() => expect(asked).toContain('/api/rooms/room-0/messages'))
})

test('a one-to-one is asked for while the agents are still being read', async () => {
  const asked = load('/b?with=helper-0', 2, ['/api/agents', '/api/jobs'])
  await waitFor(() => expect(asked).toContain('/api/agents/helper-0/direct'))
})
