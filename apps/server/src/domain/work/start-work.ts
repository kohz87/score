import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { JobSource } from '@score/contract'
import { z } from 'zod'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { agentAdmits } from '../agent-lifecycle.ts'
import { roomMembers } from '../exchanges/actions.ts'
import { reopenJob } from '../exchanges/job-life.ts'
import { createJob, updateJob } from '../exchanges/store.ts'
import { defaultJobId } from '../job-sessions.ts'
import { reserveMessageRun } from '../message-runs.ts'
import { namesFor } from '../not-in-room.ts'
import { turnRefusal } from '../room-agents.ts'
import { rewindingRooms } from '../room-rewinding.ts'
import { storeMessage } from '../rooms.ts'
import {
  workKind,
  type WorkKindName,
  type WorkOptions,
  type WorkRef,
  type WorkTerms,
} from './kinds.ts'

// Starting work (RT.R5-2): this text, in that chat, for that agent. A group chat gets a job of its own for it. In a Direct
// chat a schedule goes on in its one thread, so the agent remembers the last time; that thread also holds the person's talk, so
// such work is known by its opening message (`message_runs.chain_id` of its turns), never by the job. A trigger's call is a job of
// its own there too (RT.U3-16): its text comes from outside and stays apart from that talk. So is a task (RT.U5-6): it has the
// person's words and what it waits for, and nothing of the talk, so words from outside that the talk has read don't reach it.

export interface WorkCall extends WorkRef, WorkTerms {
  kind: WorkKindName
  title: string
  /** What the agent is told. A trigger's is redacted before; a person's own words stay as they are. */
  opening: string
  source: JobSource
}

const RoomSchema = z.object({
  role: z.string(),
  routing: z.string(),
  archived: z.number(),
  lead_agent_id: z.string().nullable(),
})
type WorkRoom = z.infer<typeof RoomSchema>
interface Refusal {
  error: HttpError
  passes: boolean
}

function workRoom(sqlite: DatabaseSync, roomId: string): WorkRoom {
  const row = sqlite
    .prepare('SELECT role, routing, archived, lead_agent_id FROM rooms WHERE id = ?')
    .get(roomId)
  if (!row) throw new HttpError(404, 'not_found', 'Couldn’t find that room.')
  return RoomSchema.parse(row)
}

/**
 * Why the chat starts no work at all just now, whoever it is for; what waits there goes on waiting. `passes`: it ends without
 * anybody's doing, so a new call waits too.
 */
export function chatRefusal(
  sqlite: DatabaseSync,
  roomId: string,
  { hold }: WorkOptions,
): Refusal | null {
  const no = (error: HttpError, passes = false) => ({ error, passes })
  if (hold != null) return no(new HttpError(423, 'execution_frozen', hold, { notice: hold }))
  if (workRoom(sqlite, roomId).archived)
    return no(new HttpError(409, 'conflict', 'This chat is archived.'))
  // A message stored now could be undone with the ones the rewind takes back (fixed-bugs-2 #9, #48).
  if (rewindingRooms.has(roomId))
    return no(
      new HttpError(409, 'conflict', 'This chat is being rewound. Try again in a moment.'),
      true,
    )
  return null
}

/** Why this call can't start in its chat. `passes`: only its lead isn't ready, which ends without anybody's doing. */
export function callRefusal(
  sqlite: DatabaseSync,
  call: Pick<WorkCall, 'kind' | 'roomId' | 'agentId' | 'spendCapUsd'>,
): Refusal | null {
  const room = workRoom(sqlite, call.roomId)
  const no = (status: number, code: string, text: string, passes = false) => ({
    error: new HttpError(status, code, text),
    passes,
  })
  if (room.role !== 'direct' && room.routing !== 'exchanges')
    return no(409, 'conflict', 'Only rooms that route with exchanges hold several jobs.')
  // Written on the Direct chat's one thread, a cap would stop ordinary talk too.
  if (room.role === 'direct' && call.kind !== 'trigger' && call.spendCapUsd !== null)
    return no(400, 'bad_request', 'A spending limit needs a group chat.')
  if (call.agentId !== null && !roomMembers(sqlite, call.roomId).includes(call.agentId))
    return no(409, 'conflict', 'This agent isn’t in that chat.')
  const agentId = call.agentId ?? room.lead_agent_id
  // A trigger's job without a lead starts and says so; other work would hold the chat with nobody at it.
  if (agentId === null)
    return call.kind === 'trigger' ? null : no(409, 'no_lead', 'This chat has no lead to start it.')
  if (!agentAdmits(sqlite, agentId))
    return no(
      409,
      'conflict',
      'This agent isn’t ready for new work yet. Wait a moment and try again.',
      call.agentId === null,
    )
  if (call.agentId === null) return null
  const refused = turnRefusal(sqlite, { agent_id: agentId, room_id: call.roomId, hop: 0 })
  return refused === null ? null : no(422, 'unsupported_agent', refused)
}

/**
 * Starts the call now; the caller has checked that no job it has to wait for runs. Throws before it writes anything, so a
 * caller may store the reason in the same transaction. The dispatcher is the caller's to start, after the commit.
 */
export function startWork(
  sqlite: DatabaseSync,
  call: WorkCall,
  now: string,
  options: WorkOptions = {},
): { jobId: string; messageId: string; drafts: DomainEventDraft[] } {
  const kind = workKind(call.kind, options)
  const refused = chatRefusal(sqlite, call.roomId, options) ?? callRefusal(sqlite, call)
  if (refused) throw refused.error
  const { roomId } = call
  const room = workRoom(sqlite, roomId)
  const agentId = call.agentId ?? room.lead_agent_id
  const job =
    room.role === 'direct' && call.kind === 'schedule'
      ? directThread(sqlite, roomId)
      : (sameJob(sqlite, call, now) ?? ownJob(sqlite, call, now))
  const drafts = [...job.drafts]
  const messageId = randomUUID()
  drafts.push(
    ...storeMessage(
      sqlite,
      {
        id: messageId,
        roomId,
        author: { kind: 'you' },
        to: agentId ? [agentId] : [],
        parts: [
          { kind: 'text', text: call.opening },
          ...(agentId
            ? []
            : [
                {
                  kind: 'notice' as const,
                  code: 'no_lead' as const,
                  text: 'The team has no lead yet, so nobody was asked to start.',
                },
              ]),
        ],
        createdAt: now,
        streaming: false,
        refs: [],
        jobId: job.id,
      },
      now,
    ),
  )
  // As a person's own message does there.
  if (room.role === 'direct' && agentId)
    drafts.push(...updateJob(sqlite, job.id, { holder: agentId, state: 'working' }, now))
  if (agentId)
    reserveMessageRun(
      sqlite,
      {
        parentMessageId: messageId,
        roomId,
        agentId,
        chainId: messageId,
        hop: 0,
        input: call.opening,
        agents: namesFor(sqlite, agentId),
        // Named on the turn, so the chat's own choice of model neither wins nor changes (`modelForTurn`).
        ...(call.model ? { model: call.model.model } : {}),
        ...(call.model?.provider ? { provider: call.model.provider } : {}),
      },
      now,
    )
  drafts.push(...kind.started(sqlite, call, { jobId: job.id, messageId }, now))
  return { jobId: job.id, messageId, drafts }
}

function directThread(sqlite: DatabaseSync, roomId: string) {
  const id = defaultJobId(sqlite, roomId)
  if (id === null) throw new Error('A chat without its own thread.')
  return { id, drafts: [] as DomainEventDraft[] }
}

/** The job of the last try, open again. Its marks for words from outside are still on it, as those words are still in it. */
function sameJob(sqlite: DatabaseSync, { goesOnIn, roomId }: WorkCall, now: string) {
  if (goesOnIn == null) return null
  const job = sqlite
    .prepare(
      `SELECT state FROM jobs WHERE id = ? AND room_id = ? AND is_default = 0 AND deleted_at IS NULL`,
    )
    .get(goesOnIn, roomId)
  if (!job) return null
  return {
    id: goesOnIn,
    drafts: job['state'] === 'closed' ? reopenJob(sqlite, goesOnIn, now) : [],
  }
}

function ownJob(sqlite: DatabaseSync, call: WorkCall, now: string) {
  const made = createJob(sqlite, call.roomId, call.title, now, {
    ...(call.spendCapUsd === null ? {} : { spendCapUsd: call.spendCapUsd }),
  })
  sqlite
    .prepare('UPDATE jobs SET source = ? WHERE id = ?')
    .run(JSON.stringify(sourceOf(call)), made.job.id)
  return { id: made.job.id, drafts: made.drafts }
}

/** The source as it is stored: other work than a trigger's always says what it is, and what started it. */
export function sourceOf(call: Pick<WorkCall, 'kind' | 'startedBy' | 'source'>): JobSource {
  return call.kind === 'trigger'
    ? call.source
    : { ...call.source, kind: call.kind, triggerId: call.startedBy }
}
