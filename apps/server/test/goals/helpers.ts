import type { GoalOrders } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { makeGoal, saveOrders, startGoal } from '../../src/domain/goals/acts.ts'
import type { GoalServices } from '../../src/domain/goals/seam.ts'
import { goalRow, newestOrders } from '../../src/domain/goals/store.ts'
import { goalView } from '../../src/domain/goals/view.ts'
import { defaultJobId } from '../../src/domain/job-sessions.ts'
import { dir, insertRow } from '../db-helpers.ts'
import { migrated, NOW, storeAgent, storeProfile } from '../engines/engines-helpers.ts'

// A goal in the chat of Atlas (Codex), with Birch (Claude Code) and Cedar (an agent of Score's own) beside it. No process runs.

export const AT = NOW
export const ROOM = 'chat-atlas'
/** Everything that a server may have for goals; the runner only counts. */
export const services = {
  runner: { wake: () => undefined, halt: () => undefined },
  commands: () => ['make test', 'make build'],
  screens: (_: DatabaseSync, agentId: string) => (agentId === 'birch' ? ['browser' as const] : []),
} satisfies GoalServices

let made: { dir: string; sqlite: DatabaseSync } | undefined
/** For a property the same home again, without its goals: a new one takes a tenth of a second. */
export function team(): DatabaseSync {
  if (made?.dir === dir) {
    made.sqlite.exec('DELETE FROM goals; DELETE FROM messages')
    return made.sqlite
  }
  const db = migrated()
  made = { dir, sqlite: db.sqlite }
  storeAgent(db, 'atlas', 'codex')
  storeAgent(db, 'birch', 'claude-code')
  storeProfile(db, 'cedar', 'score')
  storeAgent(db, 'gone', 'codex', true)
  insertRow(db.sqlite, 'rooms', {
    ...{ id: ROOM, name: 'atlas', kind: 'direct', lead_agent_id: 'atlas', members: '["atlas"]' },
    ...{ created_at: AT, updated_at: AT, role: 'direct' },
  })
  return db.sqlite
}

let count = 0
/** A card that nobody filled in yet, with its message. */
export function newGoal(
  sqlite: DatabaseSync,
  text = 'Tidy the list.',
  roomId = ROOM,
  added: string[] = [],
): string {
  const id = `goal-${++count}`
  const messageId = `message-${count}`
  const jobId = defaultJobId(sqlite, roomId)!
  insertRow(sqlite, 'messages', {
    ...{ id: messageId, room_id: roomId, author_kind: 'you', to: '[]', refs: '[]', streaming: 0 },
    parts: JSON.stringify([{ kind: 'goal', goalId: id }]),
    ...{ created_at: AT, updated_at: AT },
  })
  makeGoal(sqlite, { id, roomId, jobId, messageId, agentId: 'atlas', text, added }, AT)
  return id
}
/** A room with Atlas, Birch and Cedar, where nobody leads. */
export function newRoom(sqlite: DatabaseSync, members = ['atlas', 'birch', 'cedar']): string {
  const id = `room-${++count}`
  insertRow(sqlite, 'rooms', {
    ...{ id, name: `Room ${count}`, kind: 'room', members: JSON.stringify(members) },
    ...{ created_at: AT, updated_at: AT, role: 'room', routing: 'exchanges' },
  })
  return id
}

export const view = (sqlite: DatabaseSync, id: string) => goalView(sqlite, id, services)
export function change(sqlite: DatabaseSync, id: string, orders: Partial<GoalOrders>, now = AT) {
  const { version } = goalRow(sqlite, id)
  const next = { ...newestOrders(sqlite, id).orders, ...orders }
  return saveOrders(sqlite, id, { version, orders: next }, { services, now })
}
export const see = (id: string, words = `Line ${id}`) => ({ id, kind: 'see' as const, words })

/** Filled in and started; it waits for the runner. */
export function started(sqlite: DatabaseSync, orders: Partial<GoalOrders> = {}): string {
  const id = newGoal(sqlite)
  change(sqlite, id, { added: ['birch'], ...orders })
  startGoal(sqlite, id, goalRow(sqlite, id).version, { services, now: AT })
  return id
}
