import type { DatabaseSync } from 'node:sqlite'
import type { DomainEventDraft } from '../../../hub/ingest.ts'
import { readAgent } from '../../agents.ts'
import { defaultJobId } from '../../job-sessions.ts'
import { insertRoom, roomChanged, storeMessage } from '../../rooms.ts'
import { agentsOf, onTheList } from '../orders.ts'
import { chatAgent, newestOrders, roomOfGoal, type GoalRow } from '../store.ts'
import { newGoalRoomId } from './room-id.ts'
import { roomOfChat, type GoalRoom } from './store.ts'

// The room where a goal is worked on (decision 241). One for all goals of a chat, so each agent keeps its session. Its members are
// the agents on the card and nobody else, so a hand-over can reach only them.

function freeName(sqlite: DatabaseSync, base: string): string {
  const taken = sqlite.prepare('SELECT 1 FROM rooms WHERE name = ?')
  for (let n = 1; ; n += 1) {
    const name = n === 1 ? base : `${base} (${n})`
    if (!taken.get(name)) return name
  }
}

/** The room, made when there is none, with the members and the project of now. */
export function roomForGoal(
  sqlite: DatabaseSync,
  goal: GoalRow,
  now: string,
): { room: GoalRoom; events: DomainEventDraft[] } {
  const { orders } = newestOrders(sqlite, goal.id)
  const listed = onTheList(orders, agentsOf(sqlite, goal.id)).agents.map(({ agentId }) => agentId)
  const members = listed.length ? listed : [orders.starts]
  const old = roomOfChat(sqlite, goal.job_id)
  // Its agents work in the project of the chat, if that has one: the one of now, for the chat's may be another than last time.
  const inProject = (roomId: string) =>
    sqlite
      .prepare(
        'UPDATE rooms SET workspace_id = (SELECT workspace_id FROM rooms WHERE id = ?) WHERE id = ?',
      )
      .run(goal.room_id, roomId)
  if (old) {
    inProject(old.room_id)
    return { room: old, events: membersAre(sqlite, old.room_id, members, now) }
  }
  const roomId = newGoalRoomId()
  const agent = chatAgent(sqlite, goal) ?? orders.starts
  const whose = roomOfGoal(sqlite, goal)?.name ?? readAgent(sqlite, agent)?.name ?? agent
  const name = freeName(sqlite, `Goals of ${whose}`)
  insertRoom(sqlite, { id: roomId, name, kind: 'room', leadAgentId: null, members }, now)
  inProject(roomId)
  const room = { chat_job_id: goal.job_id, room_id: roomId, job_id: defaultJobId(sqlite, roomId)! }
  sqlite
    .prepare(
      'INSERT INTO goal_rooms (chat_job_id, room_id, job_id, created_at) VALUES (?, ?, ?, ?)',
    )
    .run(room.chat_job_id, room.room_id, room.job_id, now)
  return { room, events: roomChanged(sqlite, roomId, now) }
}

/** At the start of each round: a change of the card holds from then on. */
export function membersAre(
  sqlite: DatabaseSync,
  roomId: string,
  members: readonly string[],
  now: string,
): DomainEventDraft[] {
  const next = JSON.stringify(members)
  const { changes } = sqlite
    .prepare(
      'UPDATE rooms SET members = ?1, updated_at = ?2, version = version + 1 WHERE id = ?3 AND members != ?1',
    )
    .run(next, now, roomId)
  return changes ? roomChanged(sqlite, roomId, now) : []
}

/** The person's own goal as the first message there: all its turns go back to it, so they are the person's work. */
export function sayGoal(
  sqlite: DatabaseSync,
  goal: GoalRow,
  room: GoalRoom,
  now: string,
): { messageId: string; events: DomainEventDraft[] } {
  const messageId = `goal:${goal.id}`
  const { text } = newestOrders(sqlite, goal.id).orders
  const events = storeMessage(
    sqlite,
    {
      ...{ id: messageId, roomId: room.room_id, jobId: room.job_id, author: { kind: 'you' } },
      ...{ to: [], parts: [{ kind: 'text', text: text || 'A goal' }], refs: [] },
      ...{ streaming: false, createdAt: now },
    },
    now,
  )
  sqlite
    .prepare('INSERT OR IGNORE INTO goal_work (goal_id, job_id, message_id) VALUES (?, ?, ?)')
    .run(goal.id, room.job_id, messageId)
  return { messageId, events }
}
