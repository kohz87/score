import {
  RoomDeletePlanSchema,
  SessionContextSchema,
  SessionContextSnapshotSchema,
  CompactAcceptedSchema,
  type CompactFailureReason,
  type CompactRequest,
  type RoomDeletePlan,
  type SessionCompacted,
  type SessionContext,
} from '@score/contract'
import { apiFetch } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'
import { defineStreamQuery } from '../../data/resync.ts'

/** The agent's session for a room, as the server names it (an imported room's continued session stands behind it). */
export const roomSessionId = (roomId: string, agentId: string) => `score-${roomId}-${agentId}`

const sessionPath = (agentId: string, sessionId: string) =>
  `agents/${encodeURIComponent(agentId)}/sessions/${encodeURIComponent(sessionId)}`

export async function fetchDeletePlan(roomId: string): Promise<RoomDeletePlan> {
  return RoomDeletePlanSchema.parse(
    await apiFetch(`rooms/${encodeURIComponent(roomId)}/delete-plan`),
  )
}

export async function deleteRoom(roomId: string, confirm: string, key: string): Promise<void> {
  await apiFetch(`rooms/${encodeURIComponent(roomId)}`, {
    method: 'DELETE',
    headers: { 'Idempotency-Key': key },
    body: JSON.stringify({ confirm }),
  })
}

/** Asks for it; the answer is the stream's `session.compacted` (it takes a model call). */
export async function startCompaction(
  agentId: string,
  sessionId: string,
  /** How much stays word for word; for Claude Code what the summary must keep. */
  asked: CompactRequest,
): Promise<string> {
  return CompactAcceptedSchema.parse(
    await apiFetch(`${sessionPath(agentId, sessionId)}/compact`, {
      method: 'POST',
      headers: { 'Idempotency-Key': newId() },
      body: JSON.stringify(asked),
    }),
  ).commandId
}

/** Ends only the compaction that runs; what came of it is told by the stream as ever. */
export async function stopCompaction(agentId: string, sessionId: string): Promise<void> {
  await apiFetch(`${sessionPath(agentId, sessionId)}/compact/stop`, {
    method: 'POST',
    headers: { 'Idempotency-Key': newId() },
    body: '{}',
  })
}

let moments = 0
/** Tells what came first: a later one is the higher number. */
export const nextMoment = (): number => ++moments

export interface SessionContextState {
  /** When this was asked for (`nextMoment`). */
  began: number
  context: SessionContext
  /** The latest answer to a compact request seen on the stream since this page opened. */
  compaction: SessionCompacted | null
  /** The last that was told of a shortening nobody asked for: the size has to be read again. */
  told?: string
}

export async function fetchSessionContext(
  agentId: string,
  sessionId: string,
): Promise<SessionContext> {
  const snapshot = SessionContextSnapshotSchema.parse(
    await apiFetch(`${sessionPath(agentId, sessionId)}/context`),
  )
  return SessionContextSchema.parse(snapshot)
}

export function sessionContextQuery(agentId: string, sessionId: string) {
  // A snapshot refetch (after a compaction, after a reply) must not forget the answer it was refetched for.
  let latest: SessionCompacted | null = null
  return defineStreamQuery<SessionContextState>({
    key: ['chat', 'session-context', agentId, sessionId],
    async fetch(signal) {
      const began = nextMoment()
      const context = SessionContextSchema.parse(
        await apiFetch(`${sessionPath(agentId, sessionId)}/context`, { signal }),
      )
      // It holds no answer, so it covers none: one that was given before it was read, and comes after it, still counts.
      return { asOfSeq: 0, data: { began, context, compaction: latest } }
    },
    types: ['session.compacted'],
    reduce(data, event) {
      if (
        event.type !== 'session.compacted' ||
        event.data.agentId !== agentId ||
        event.data.sessionId !== sessionId
      )
        return data
      if (event.data.commandId.startsWith('shortened:')) return { ...data, told: `${event.seq}` }
      latest = event.data
      return { ...data, compaction: event.data }
    },
  })
}

export const COMPACT_FAILURE_TEXT: Record<CompactFailureReason, string> = {
  bridge_unavailable:
    'Score’s plugin isn’t running in this agent’s gateway, so the chat couldn’t be summed up.',
  no_answer: 'No answer came in time. The chat may or may not have been summed up.',
  session_busy: 'The agent is working in this chat right now. Try again in a moment.',
  lock_held: 'This chat is already being summed up. Try again in a moment.',
  no_session: 'This agent hasn’t said anything in this chat yet.',
  compact_failed: 'This chat couldn’t be summed up.',
}

// Same rule as the API (PLAN 5.26): "#launch" or "launch", optionally followed by #tag words.
const ROOM_NAME = /^#?[a-z0-9][a-z0-9-]{0,63}( #[a-z0-9][a-z0-9-]{0,31}){0,8}$/

/** What is wrong with a typed room name, or null when the API will take it. */
export function roomNameProblem(text: string): string | null {
  const name = text.trim()
  if (!name) return 'Give the room a name.'
  if (!ROOM_NAME.test(name))
    return 'Use lowercase letters, numbers and dashes, like “launch” or “launch #q4”.'
  return null
}
