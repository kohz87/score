import type { CodeAboutRequest, Message, Room } from '@score/contract'

// The chats of scripted boards for the tests of the bar: made once for a board and an agent, with their messages, models and
// efforts. Written from contract sections 5 and 28. Not part of the app.

const AT = '2026-12-24T08:00:00.000Z'
export const MODELS = ['small', 'medium', 'large', 'deep', 'fast', 'vision', 'code', 'long']

export class TestChats {
  rooms: Room[] = []
  /** Newest first, by room. */
  messages = new Map<string, Message[]>()
  /** What was set, by `room agent`. */
  models = new Map<string, string>()
  efforts = new Map<string, string>()
  approvals: unknown[] = []
  /** Every request that changes something, in its order. */
  asked: { path: string; body: unknown; key: string | null }[] = []
  /** The next requests that change something fail: with this status, or without an answer. */
  fail: (number | 'cut')[] = []
  /** Requests that change something wait for this. */
  gate: Promise<void> | null = null
  tell: (type: string, data: unknown) => void = () => {}
  private made = 0

  say(roomId: string, over: Partial<Message>): Message {
    const message: Message = {
      ...{ id: `message-${++this.made}`, roomId, author: { kind: 'you' }, to: [], parts: [] },
      ...{ createdAt: new Date(Date.parse(AT) + this.made * 1_000).toISOString() },
      ...{ streaming: false, refs: [], ...over },
    }
    this.messages.set(roomId, [message, ...(this.messages.get(roomId) ?? [])])
    this.tell('message.created', message)
    return message
  }
  busy(roomId: string, activeAgents: string[]) {
    this.rooms = this.rooms.map((room) => (room.id === roomId ? { ...room, activeAgents } : room))
    this.tell(
      'room.upserted',
      this.rooms.find(({ id }) => id === roomId),
    )
  }
  chatOf(boardId: string, boardName: string, agentId: string): { room: Room; made: boolean } {
    const known = this.rooms.find(
      (room) => room.boardId === boardId && room.leadAgentId === agentId,
    )
    if (known) return { room: known, made: false }
    const room: Room = {
      ...{ id: `chat-${boardId}-${agentId}`, name: `Board: ${boardName}`, kind: 'room', boardId },
      ...{ leadAgentId: agentId, members: [agentId], unread: 0, activeAgents: [], channels: [] },
    }
    this.rooms = [...this.rooms, room]
    this.tell('room.upserted', room)
    return { room, made: true }
  }

  /** The answer to a request about chats; undefined when it is about something else. */
  async answer(
    url: URL,
    method: string,
    body: Record<string, unknown> | null,
    key: string | null,
    boardName: (id: string) => string | undefined,
  ): Promise<Response | undefined> {
    const [, , area, id = '', rest, who = '', act] = url.pathname.split('/')
    const ofBoard = area === 'boards' && rest === 'chats'
    if (method !== 'GET' && (ofBoard || area === 'rooms')) {
      this.asked.push({ path: `${method} ${url.pathname}`, body, key })
      await this.gate
      const fails = this.fail.shift()
      if (fails === 'cut') throw new TypeError('Failed to fetch')
      if (fails !== undefined)
        return Response.json(
          { error: { code: 'validation', message: 'That is too long.' } },
          { status: fails },
        )
    }
    if (ofBoard) {
      const { room, made } = this.chatOf(id, boardName(id) ?? '', body!.agentId as string)
      return Response.json(room, { status: made ? 201 : 200 })
    }
    if (area === 'approvals')
      return Response.json({ asOfSeq: 0, items: this.approvals, nextCursor: null })
    if (area === 'questions' || area === 'jobs') return Response.json({ asOfSeq: 0, items: [] })
    if (area === 'model-providers') {
      if (rest === 'models')
        return Response.json({
          items: MODELS.map((model) => ({ model, label: model, contextTokens: null })),
        })
      return Response.json({
        items: [
          {
            ...{ id: 'home', kind: 'openai-compatible', label: 'Home', local: true, key: null },
            ...{ baseUrl: 'http://127.0.0.1:1/v1', pricing: 'free', keyProblem: null, inUseBy: [] },
          },
        ],
      })
    }
    if (area === 'agents' && rest === 'efforts')
      return Response.json({ agentId: id, own: null, levels: ['low', 'high'], chats: [] })
    if (area !== 'rooms') return undefined
    if (!id) return Response.json({ asOfSeq: 0, rooms: this.rooms, directs: [], projects: [] })
    if (act === 'stop') return Response.json({ ok: true })
    if (rest === 'models' || rest === 'efforts') return this.set(id, rest, method, who, body)
    if (rest === 'jobs') return Response.json({ asOfSeq: 0, items: [] })
    if (rest !== 'messages') return undefined
    if (method === 'GET')
      return Response.json({ asOfSeq: 0, items: this.messages.get(id) ?? [], nextCursor: null })
    const { code } = body as { code?: CodeAboutRequest }
    const parts: Message['parts'] = [{ kind: 'text', text: body!.text as string }]
    if (code) {
      const { folder, path, lines } = code
      const range = lines && { from: lines.from, to: lines.to }
      const name = folder.slice(folder.indexOf(':') + 1)
      parts.push({ kind: 'code', folder, name, worksIn: folder, path, lines: range })
    }
    // To a direct chat it goes without a name.
    const to = (body!.to as string[] | undefined) ?? []
    return Response.json({ message: this.say(id, { parts, to }), routedTo: to, command: null })
  }

  private set(
    roomId: string,
    what: 'models' | 'efforts',
    method: string,
    agentId: string,
    body: Record<string, unknown> | null,
  ): Response {
    const kept = this[what]
    const modelOf = (label: string | undefined) =>
      label === undefined ? null : { roomId, agentId, model: label, provider: null, label }
    if (method === 'GET') {
      const items = [...kept].flatMap(([of, value]) => {
        const [room, agent] = of.split(' ')
        if (room !== roomId) return []
        return what === 'models'
          ? { ...modelOf(value), agentId: agent }
          : { roomId, agentId: agent, effort: value }
      })
      return Response.json({ asOfSeq: 0, items })
    }
    const of = `${roomId} ${agentId}`
    const replaced = modelOf(kept.get(of))
    const next = body![what === 'models' ? 'model' : 'effort'] as string | null
    if (next === null) kept.delete(of)
    else kept.set(of, next)
    if (what === 'efforts') {
      this.tell('effort.changed', { roomId, agentId, effort: next, reason: 'person' })
      return Response.json({ roomId, agentId, effort: next })
    }
    this.tell('model.changed', { roomId, agentId, model: next, label: next, reason: 'person' })
    return Response.json({ roomId, agentId, current: modelOf(next ?? undefined), replaced })
  }
}
