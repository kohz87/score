import type { Message } from '@score/contract'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { ScoreDb } from '../../db/index.ts'
import { assertAgentAdmits } from '../../domain/agent-lifecycle.ts'
import { assertRoomFree } from '../../domain/orchestration/ownership.ts'
import { rewindingRooms } from '../../domain/room-rewinding.ts'
import { readAllRooms, readRoom, roomRow, storeMessage } from '../../domain/rooms.ts'
import { HttpError } from '../../errors.ts'
import { redact } from '../../redact.ts'
import { checkText, MAX_LIST } from './limits.ts'
import type { OwnTool } from './types.ts'

const POST_BYTES = 8 * 1024

const memberRoom = (
  sqlite: Parameters<Parameters<ScoreDb['read']>[0]>[0],
  roomId: string,
  agentId: string,
) => {
  const room = readRoom(sqlite, roomId, roomRow(sqlite, roomId).updated_at)
  // Unknown rooms and rooms the agent is not in look the same.
  if (!room.members.includes(agentId))
    throw new HttpError(404, 'not_found', 'Couldn’t find that room.')
  return room
}

const list: OwnTool = {
  name: 'rooms.list',
  writes: false,
  description:
    'List the Score rooms you are in, with a short preview of the latest message in each.',
  input: {},
  run: ({ agentId }, _args, { db }) =>
    db.read((sqlite) => ({
      rooms: readAllRooms(sqlite, new Date().toISOString())
        .filter((room) => room.members.includes(agentId) && room.archived !== true)
        .slice(0, MAX_LIST)
        .map((room) => {
          const last = sqlite
            .prepare(
              'SELECT author_kind, author_agent_id, parts FROM messages WHERE room_id = ? AND deleted_at IS NULL ORDER BY created_at DESC, rowid DESC LIMIT 1',
            )
            .get(room.id) as
            { author_kind: string; author_agent_id: string | null; parts: string } | undefined
          const parts = last ? (JSON.parse(last.parts) as { kind: string; text?: string }[]) : []
          return {
            id: room.id,
            name: room.name,
            kind: room.kind,
            members: room.members,
            lastMessage: last
              ? {
                  from: last.author_kind === 'agent' ? last.author_agent_id : 'owner',
                  preview: redact(parts.find((part) => part.kind === 'text')?.text ?? '').slice(
                    0,
                    300,
                  ),
                }
              : null,
          }
        }),
    })),
}

const post: OwnTool<{ roomId: string; text: string }> = {
  name: 'rooms.post',
  writes: true,
  description:
    'Post a message into a Score room you are in. It appears as written by you, tagged "via MCP". It does not wake other agents, and @mentions in it are not routed.',
  input: {
    roomId: z.string().min(1).max(200),
    text: z.string().min(1).max(POST_BYTES),
  },
  async run({ agentId }, { roomId, text: body }, { db, access, ingest }) {
    checkText(body, POST_BYTES)
    db.read((sqlite) => {
      assertRoomFree(sqlite, roomId, 'mcp.rooms.post')
      memberRoom(sqlite, roomId, agentId)
      assertAgentAdmits(sqlite, agentId)
    })
    if (rewindingRooms.has(roomId))
      throw new HttpError(409, 'conflict', 'This room is being rewound. Try again in a moment.')
    const release = access.reservePost(agentId, 'rooms.post')
    const id = randomUUID()
    try {
      await ingest.submit({
        source: 'mcp',
        identity: randomUUID(),
        apply({ sqlite, now }) {
          // Checked again in the writing transaction: membership, a rewind or the agent's lifecycle may have
          // changed while this waited in the queue.
          assertRoomFree(sqlite, roomId, 'mcp.rooms.post')
          memberRoom(sqlite, roomId, agentId)
          assertAgentAdmits(sqlite, agentId)
          if (rewindingRooms.has(roomId))
            throw new HttpError(
              409,
              'conflict',
              'This room is being rewound. Try again in a moment.',
            )
          const message: Message = {
            id,
            roomId,
            author: { kind: 'agent', agentId },
            to: [],
            parts: [{ kind: 'text', text: redact(body), via: 'mcp' }],
            createdAt: now,
            streaming: false,
            refs: [],
          }
          return storeMessage(sqlite, message, now)
        },
      })
    } catch (error) {
      release()
      throw error
    }
    return { messageId: id }
  },
}

export const ROOM_TOOLS: readonly OwnTool[] = [list, post]
