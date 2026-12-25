import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { meetStrangers, type StrangerWords } from '../connector-sign-in/strangers.ts'
import { roomMembers } from '../exchanges/actions.ts'
import { defaultJobId } from '../job-sessions.ts'
import { nameOf } from '../not-in-room.ts'
import { storeMessage } from '../rooms-messages.ts'
import { quoted } from '../score-tasks/opening.ts'
import type { TaskRow } from '../score-tasks/rows.ts'

// Results that come back to a group chat (RT.U5-6). Its job may be over by then, and whoever gave the work may have left.

const NOTICE = 500

/** Whether the agent can still be told something in that chat. */
export function isThere(sqlite: DatabaseSync, roomId: string, agentId: string): boolean {
  const room = sqlite.prepare('SELECT role, archived FROM rooms WHERE id = ?').get(roomId)
  if (room === undefined) return false
  if (room['role'] === 'direct') return true
  return room['archived'] === 0 && roomMembers(sqlite, roomId).includes(agentId)
}

export const isGroup = (sqlite: DatabaseSync, roomId: string): boolean =>
  sqlite.prepare("SELECT 1 FROM rooms WHERE id = ? AND role != 'direct'").get(roomId) !== undefined

/** Where the room goes on: in that job, or in its own thread when the job is over. Opening it again would hold up the next one. */
export function goesOnIn(sqlite: DatabaseSync, roomId: string, jobId: string): string {
  const open = sqlite
    .prepare(
      "SELECT 1 FROM jobs WHERE id = ? AND deleted_at IS NULL AND state NOT IN ('done', 'closed')",
    ) // prettier-ignore
    .get(jobId)
  return open === undefined ? (defaultJobId(sqlite, roomId) ?? jobId) : jobId
}

interface Line {
  roomId: string
  jobId: string
  /** In whose name it stands: an agent's messages start nobody when they are stored. */
  agentId: string
  notice: string
  text?: string
}
/** A line from Score in the room, with what came of the work below it. */
export function roomLine(sqlite: DatabaseSync, line: Line, now: string) {
  const id = randomUUID()
  const { roomId, jobId, agentId, notice, text } = line
  const drafts: DomainEventDraft[] = storeMessage(
    sqlite,
    {
      ...{ id, roomId, jobId, author: { kind: 'agent', agentId }, to: [], refs: [] },
      ...{ createdAt: now, streaming: false },
      parts: [
        { kind: 'notice', code: 'work_back', text: notice.slice(0, NOTICE) },
        ...(text ? [{ kind: 'text' as const, text }] : []),
      ],
    },
    now,
  )
  return { id, drafts }
}

/** Nobody is there to hear it, so what is done stands in the room for everybody else. What needs the person has its card. */
export function leaveInRoom(
  sqlite: DatabaseSync,
  from: { roomId: string; jobId: string; agentId: string },
  done: readonly { task: TaskRow; words: string; things: readonly StrangerWords[] }[],
  now: string,
): DomainEventDraft[] {
  const { roomId, agentId } = from
  const jobId = goesOnIn(sqlite, roomId, from.jobId)
  return done.flatMap(({ task, words, things }) => {
    // Whoever works there reads it from now on.
    meetStrangers(sqlite, { jobId }, things)
    const by = task.assignee ?? agentId
    return roomLine(
      sqlite,
      {
        ...{ roomId, jobId, agentId: by },
        notice: `T-${task.n} is done. ${nameOf(sqlite, agentId)}, who gave it out, isn’t in this room any more, so the result stands here.`,
        text: quoted(`${task.title}\n${words}`),
      },
      now,
    ).drafts
  })
}
