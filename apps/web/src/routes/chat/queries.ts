import {
  AgentsSnapshotSchema,
  type Approval,
  MessagePageSchema,
  RoomsSnapshotSchema,
  RoomVersionsSchema,
  type RoomVersion,
  type Message,
  type StreamEvent,
} from '@score/contract'
import { apiFetch } from '../../data/api.ts'
import { defineStreamQuery } from '../../data/resync.ts'
import { readApprovalsPage } from '../../data/unread-approvals.ts'
import { withNewest, type Place } from './page-bound.ts'

const MessagesSnapshotSchema = MessagePageSchema

export const roomsQuery = defineStreamQuery({
  key: ['chat', 'rooms'],
  async fetch(signal) {
    const { asOfSeq, ...data } = RoomsSnapshotSchema.parse(await apiFetch('rooms', { signal }))
    return { asOfSeq, data }
  },
  types: ['room.upserted', 'room.deleted', 'room-project.upserted'],
  reduce(data, event) {
    const sort = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name)
    if (event.type === 'room-project.upserted')
      return {
        ...data,
        projects: [...data.projects.filter((item) => item.id !== event.data.id), event.data].sort(
          sort,
        ),
      }
    if (event.type === 'room.deleted')
      return {
        ...data,
        rooms: data.rooms.filter((room) => room.id !== event.data.id),
        directs: data.directs.filter((room) => room.id !== event.data.id),
      }
    // The team room belongs to the new shell (PLAN 11.1b); the classic Chat never lists it.
    if (event.type !== 'room.upserted' || event.data.role === 'team') return data
    const rooms = data.rooms.filter((room) => room.id !== event.data.id)
    const directs = data.directs.filter((room) => room.id !== event.data.id)
    const target = event.data.kind === 'room' ? rooms : directs
    target.push(event.data)
    return { ...data, rooms: rooms.sort(sort), directs: directs.sort(sort) }
  },
})
export const agentsQuery = defineStreamQuery({
  key: ['chat', 'agents'],
  async fetch(signal) {
    const { asOfSeq, items } = AgentsSnapshotSchema.parse(await apiFetch('agents', { signal }))
    return { asOfSeq, data: items }
  },
  types: ['agent.updated'],
  reduce(data, event) {
    if (event.type !== 'agent.updated') return data
    // In place: an agent that starts or finishes work keeps its spot in the dock and on Team (3.5.0); a new one joins
    // at the end.
    return data.some((agent) => agent.id === event.data.id)
      ? data.map((agent) => (agent.id === event.data.id ? event.data : agent))
      : [...data, event.data]
  },
})
export type MessagePageData = {
  items: Message[]
  nextCursor: string | null
  typing: Record<string, string>
  /** The job the page lists (the room's default job); absent from older servers. */
  jobId?: string | null
  /** Where the page begins, which is where `nextCursor` goes on; its messages there can have been deleted since. */
  start?: Place
  /** Newer messages than this one wait on the server (page-bound.ts); `sentLater`: one of them is your own. */
  later?: Place
  sentLater?: boolean
  /** Topics deleted since the page was read; `stale`: one of them came back, so the page has to be read again. */
  goneJobs?: string[]
  stale?: boolean
}
function applyLane(
  message: Message,
  event: Extract<StreamEvent, { type: 'lane.upserted' }>,
): Message {
  const { briefId, agentId, block } = event.data
  if (!message.parts.some((part) => part.kind === 'plan' && part.briefId === briefId))
    return message
  return {
    ...message,
    parts: message.parts.map((part) => {
      if (part.kind !== 'plan' || part.briefId !== briefId) return part
      const lanes = part.lanes.some((lane) => lane.agentId === agentId)
        ? part.lanes
        : [...part.lanes, { agentId, blocks: [] }]
      return {
        ...part,
        lanes: lanes.map((lane) =>
          lane.agentId !== agentId
            ? lane
            : {
                ...lane,
                blocks: lane.blocks.some((item) => item.id === block.id)
                  ? lane.blocks.map((item) => (item.id === block.id ? block : item))
                  : [...lane.blocks, block],
              },
        ),
      }
    }),
  }
}
export function reduceMessages(
  data: MessagePageData,
  event: StreamEvent,
  roomId: string,
  latest: boolean,
) {
  if (event.type === 'lane.upserted' && event.data.briefId)
    return { ...data, items: data.items.map((message) => applyLane(message, event)) }
  if (!('roomId' in event.data) || event.data.roomId !== roomId) return data
  if (event.type === 'typing') {
    const typing = { ...data.typing }
    if (event.data.text === null) delete typing[event.data.agentId]
    else typing[event.data.agentId] = event.data.text
    return { ...data, typing }
  }
  if (event.type === 'message.deleted')
    return { ...data, items: data.items.filter((item) => item.id !== event.data.messageId) }
  if (event.type === 'message.updated')
    return {
      ...data,
      items: data.items.map((item) =>
        item.id === event.data.messageId
          ? {
              ...item,
              ...(event.data.editedBy !== undefined ? { editedBy: event.data.editedBy } : {}),
              ...(event.data.parts ? { parts: event.data.parts } : {}),
              ...(event.data.goesOn !== undefined ? { goesOn: event.data.goesOn } : {}),
            }
          : item,
      ),
    }
  if (event.type === 'message.created') {
    if (!latest) return data
    // The classic thread shows the room's default job (PLAN 11.2): a message of another job (a one-to-one in the new
    // shell) is not part of it.
    if (data.jobId && event.data.jobId && event.data.jobId !== data.jobId) return data
    // Your own message can arrive on the stream before the send's response: it takes the place of its "sending" copy
    // (same text), so the thread never shows it twice.
    const text = (message: Message) =>
      message.parts.map((part) => (part.kind === 'text' ? part.text : '')).join('\n')
    const sending =
      event.data.author.kind === 'you'
        ? data.items.find(
            (item) => item.id.startsWith('pending-') && text(item) === text(event.data),
          )
        : undefined
    return withNewest(data, event.data, sending)
  }
  if (
    event.type !== 'message.delta' &&
    event.type !== 'message.completed' &&
    event.type !== 'message.progressed'
  )
    return data
  const update = event
  return {
    ...data,
    items: data.items.map((message) => {
      if (message.id !== update.data.messageId) return message
      // The browser's own clock for the stall notice: the server's clock may differ on a LAN.
      if (update.type === 'message.progressed')
        return {
          ...message,
          progressAt: new Date().toISOString(),
          // The server's own time: every page counts from the same (RT.CC-10).
          ...(update.data.quietSince !== undefined && { quietSince: update.data.quietSince }),
        }
      if (update.type === 'message.completed')
        return {
          ...message,
          streaming: false,
          ...(update.data.parts ? { parts: update.data.parts } : {}),
          ...(update.data.speed ? { speed: update.data.speed } : {}),
          ...(update.data.goesOn ? { goesOn: true } : {}),
        }
      const parts = [...message.parts]
      const index = parts.findLastIndex((part) => part.kind === 'text')
      const part = parts[index]
      if (part?.kind === 'text')
        parts[index] = { kind: 'text', text: part.text + update.data.append }
      else parts.push({ kind: 'text', text: update.data.append })
      return { ...message, parts, progressAt: new Date().toISOString() }
    }),
  }
}
export function messagesQuery(roomId: string, before: string | null = null) {
  return defineStreamQuery<MessagePageData>({
    key: ['chat', 'messages', roomId, before],
    async fetch(signal) {
      const params = new URLSearchParams({ limit: '50' })
      if (before !== null) params.set('before', before)
      const { asOfSeq, items, nextCursor, jobId } = MessagesSnapshotSchema.parse(
        await apiFetch(`rooms/${encodeURIComponent(roomId)}/messages?${params}`, { signal }),
      )
      return { asOfSeq, data: { items, nextCursor, jobId, typing: {} } }
    },
    types: [
      'message.created',
      'message.delta',
      'message.completed',
      'message.deleted',
      'message.updated',
      'message.progressed',
      'typing',
      'lane.upserted',
    ],
    reduce: (data, event) => reduceMessages(data, event, roomId, before === null),
  })
}

// All approvals, newest first, kept live by the stream; cards look theirs up by id.
export const approvalsQuery = defineStreamQuery<Approval[]>({
  key: ['chat', 'approvals'],
  async fetch(signal) {
    const newest = readApprovalsPage(await apiFetch('approvals?status=all', { signal }))
    const found = new Map(newest.items.map((item) => [item.id, item]))
    const { asOfSeq } = newest
    // The page holds the newest 50: a request that waits longer than that is still asked for, so none is lost in a flood.
    for (let more = newest.nextCursor !== null, cursor: string | null = null; more;) {
      const params = new URLSearchParams({ status: 'pending', ...(cursor ? { cursor } : {}) })
      const page = readApprovalsPage(await apiFetch(`approvals?${params}`, { signal }))
      // A later page is the newer word. The snapshot counts from the first: events since then are replayed on it.
      for (const item of page.items) found.set(item.id, item)
      cursor = page.nextCursor
      more = cursor !== null
    }
    return { asOfSeq, data: [...found.values()] }
  },
  types: ['approval.requested', 'approval.updated'],
  reduce(data, event) {
    if (event.type !== 'approval.requested' && event.type !== 'approval.updated') return data
    const approval = event.data
    return [approval, ...data.filter((item) => item.id !== approval.id)]
  },
})

// Previous versions of a room (PLAN 5.33): the stream's `room.version.created` upserts one (also when an edit's
// correction is linked), the hidden messages themselves are read on demand.
export function versionsQuery(roomId: string) {
  return defineStreamQuery<RoomVersion[]>({
    key: ['chat', 'versions', roomId],
    async fetch(signal) {
      const { asOfSeq, items } = RoomVersionsSchema.parse(
        await apiFetch(`rooms/${encodeURIComponent(roomId)}/versions`, { signal }),
      )
      return { asOfSeq, data: items }
    },
    types: ['room.version.created'],
    reduce(data, event) {
      if (event.type !== 'room.version.created' || event.data.roomId !== roomId) return data
      const version = event.data
      return [version, ...data.filter((item) => item.id !== version.id)].sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt),
      )
    },
  })
}
