import {
  AgentEffortsSchema,
  ChatEffortRequestSchema,
  ChatEffortChangeSchema,
  ChatEffortsResponseSchema,
} from '@score/contract'
import { randomUUID } from 'node:crypto'
import type { FastifyInstance, onSendHookHandler, preHandlerHookHandler } from 'fastify'
import { z } from 'zod'
import type { ScoreDb } from '../db/index.ts'
import {
  chatEffortsOfAgent,
  chatEffortsOfRoom,
  effortLevelsOf,
  isMember,
  setChatEffort,
} from '../domain/chat-efforts.ts'
import { getScoreAgent } from '../domain/score-agents/store.ts'
import { HttpError } from '../errors.ts'
import type { EnginePort } from '../engines/registry.ts'
import { programOf } from '../engines/program.ts'
import type { Ingest } from '../hub/ingest.ts'
import { snapshot } from '../hub/snapshot.ts'

const RoomParams = z.object({ roomId: z.string().min(1).max(256) })
const MemberParams = RoomParams.extend({ agentId: z.string().min(1).max(256) })
const AgentParams = z.object({ agentId: z.string().min(1).max(256) })
const AgentQuery = z.object({ roomId: z.string().min(1).max(256).optional() })

/** Decision 178 (docs/API-CONTRACT.md §20): an agent's effort in one chat. */
export function registerChatEffortRoutes(
  app: FastifyInstance,
  deps: {
    db: ScoreDb
    ingest: Ingest
    port: Pick<EnginePort, 'engines' | 'readModelSettings'>
    mutation: { preHandler: preHandlerHookHandler[]; onSend: onSendHookHandler }
  },
): void {
  const { db, ingest, port, mutation } = deps

  // Every chat's at once, for the tags in the list of chats.
  app.get('/api/chat-efforts', async () => {
    const result = snapshot(db, (sqlite) => chatEffortsOfRoom(sqlite, null))
    return ChatEffortsResponseSchema.parse({ asOfSeq: result.asOfSeq, items: result.data })
  })

  app.get('/api/rooms/:roomId/efforts', async (request) => {
    const { roomId } = RoomParams.parse(request.params)
    const result = snapshot(db, (sqlite) => chatEffortsOfRoom(sqlite, roomId))
    return ChatEffortsResponseSchema.parse({ asOfSeq: result.asOfSeq, items: result.data })
  })

  app.put('/api/rooms/:roomId/efforts/:agentId', mutation, async (request) => {
    const { roomId, agentId } = MemberParams.parse(request.params)
    const { effort } = ChatEffortRequestSchema.parse(request.body)
    const room = db.read((sqlite) => sqlite.prepare('SELECT 1 FROM rooms WHERE id = ?').get(roomId))
    if (!room) throw new HttpError(404, 'not_found', 'Couldn’t find that chat.')
    // Going back to its own is always allowed, so a member taken out can still be cleared.
    if (effort !== null && !db.read((sqlite) => isMember(sqlite, roomId, agentId)))
      throw new HttpError(400, 'bad_request', `${agentId} isn’t in this chat.`)
    const off = effort === null ? null : port.engines.offReason(agentId)
    if (off) throw new HttpError(422, 'unsupported', off)
    const levels = db.read((sqlite) => effortLevelsOf(sqlite, agentId, roomId))
    if (effort !== null && !levels.includes(effort))
      throw new HttpError(
        400,
        'bad_request',
        levels.length
          ? `${agentId}’s model takes: ${levels.join(', ')}.`
          : `${agentId} has no effort Score can set.`,
      )
    await ingest.submit({
      source: 'rooms',
      identity: randomUUID(),
      apply: ({ sqlite, now }) => setChatEffort(sqlite, roomId, agentId, effort, now),
    })
    return ChatEffortChangeSchema.parse({ roomId, agentId, effort })
  })

  app.get('/api/agents/:agentId/efforts', async (request) => {
    const { agentId } = AgentParams.parse(request.params)
    const { roomId } = AgentQuery.parse(request.query)
    const kept = db.read((sqlite) => ({
      agent: programOf(sqlite, agentId) ?? getScoreAgent(sqlite, agentId),
      levels: effortLevelsOf(sqlite, agentId, roomId),
      chats: chatEffortsOfAgent(sqlite, agentId),
    }))
    // A level that was set for another model is kept, but not sent, so it isn't said either.
    const sent = kept.levels.find((level) => level === kept.agent?.effort) ?? null
    return AgentEffortsSchema.parse({
      agentId,
      own: kept.agent ? sent : await hermesEffort(agentId),
      levels: kept.levels,
      chats: kept.chats,
    })
  })

  /** Only for an agent Hermes runs: Score keeps the effort of every other one itself, and Hermes may be gone. */
  async function hermesEffort(agentId: string): Promise<string | null> {
    if (!(await port.engines.listAgents()).some((one) => one.id === agentId))
      throw new HttpError(404, 'not_found', 'Couldn’t find that agent.')
    // Null means the model's default, so a read that fails says so rather than claiming it.
    try {
      return (await port.readModelSettings(agentId)).effort
    } catch {
      throw new HttpError(503, 'hermes_unavailable', `Couldn’t read ${agentId}’s own effort.`)
    }
  }
}
