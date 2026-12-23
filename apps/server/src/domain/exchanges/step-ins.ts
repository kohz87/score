import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { agentAdmits } from '../agent-lifecycle.ts'
import { createBrief } from '../brief-links.ts'
import { reserveMessageRun } from '../message-runs-turns.ts'
import { agentText } from '../message-text.ts'
import { parseMessage } from '../parse.ts'
import { messageFromRow } from '../rooms-messages.ts'
import { jobState } from './job-state.ts'
import { updateJob } from './store.ts'

// A message the person writes without a name while agents are at work steps in: it starts nothing, and the next turn reads
// it (brief 11.0 §4.4). Whether a turn has read it is told by the order in which Score wrote things down (`ingest_keys`),
// not by the clock: a turn's input is fixed some time before its reply begins, and both can share a millisecond.

const PointSchema = z.object({ pos: z.number(), at: z.string() })
type Point = z.infer<typeof PointSchema>

/** Turns are looked through from the newest, no further than this. */
const NEWEST = 200

/** When a turn was given its input. A retry says again what the first attempt was told, so it has read no further. */
function readUpTo(sqlite: DatabaseSync, turnId: string): Point | null {
  const point = PointSchema.safeParse(
    sqlite
      .prepare(
        `SELECT k.rowid AS pos, k.created_at AS at FROM ingest_keys k
         WHERE k.source = 'routing' AND k.identity = 'input:' || coalesce((
           SELECT first.turn_id FROM message_runs t JOIN message_runs first ON first.chain_id = t.chain_id
             AND first.parent_message_id = t.parent_message_id AND first.agent_id = t.agent_id
             AND first.admission_input = t.admission_input
           WHERE t.turn_id = ?1 AND t.hop = 0 ORDER BY first.rowid LIMIT 1), ?1)`,
      )
      .get(turnId),
  )
  return point.success ? point.data : null
}

/** The newest point any turn of the job has read up to. */
function jobReadUpTo(sqlite: DatabaseSync, jobId: string): Point | null {
  const turns = z.array(z.object({ turn_id: z.string() })).parse(
    sqlite
      .prepare(
        `SELECT turn_id FROM message_runs WHERE job_id = ? AND purpose IS NULL
         ORDER BY created_at DESC LIMIT ?`,
      )
      .all(jobId, NEWEST),
  )
  return turns
    .map(({ turn_id }) => readUpTo(sqlite, turn_id))
    .reduce((best, point) => (point && (!best || point.pos > best.pos) ? point : best), null)
}

/** The person's messages of a job that were posted after `point`, oldest first. */
function postedAfter(sqlite: DatabaseSync, jobId: string, { pos, at }: Point): string[] {
  return z
    .array(z.object({ id: z.string() }))
    .parse(
      sqlite
        .prepare(
          `SELECT m.id FROM messages m JOIN ingest_keys k ON k.source = 'rooms' AND k.identity = m.id
         WHERE m.job_id = ? AND m.created_at >= ? AND +m.author_kind = 'you' AND m.deleted_at IS NULL
           AND k.rowid > ? ORDER BY k.rowid`,
        )
        .all(jobId, at, pos),
    )
    .map(({ id }) => id)
}

/**
 * What the person wrote between the moment an agent's last turn was given its input and the moment its reply began: by the
 * times of the messages it looks read. Null when there is nothing, which is nearly always.
 */
export function missedByLastTurn(
  sqlite: DatabaseSync,
  jobId: string,
  last: { id: string; created_at: string },
): { from: string; ids: string[] } | null {
  const turn = sqlite.prepare('SELECT turn_id FROM message_runs WHERE message_id = ?').get(last.id)
  const point = turn && readUpTo(sqlite, z.object({ turn_id: z.string() }).parse(turn).turn_id)
  if (!point) return null
  const ids = postedAfter(sqlite, jobId, point)
  return ids.length ? { from: point.at, ids } : null
}

/**
 * The work of a job has ended and the person stepped in after its last turn was given its input, so no turn will read it.
 * The message then goes where one without a name goes when nobody is at work: to the lead, as a turn. Null when there is no
 * such message, or something is still to come that will read it (a turn, an exchange that is paused).
 */
export function giveUnreadStepIn(
  sqlite: DatabaseSync,
  job: { id: string; roomId: string; agents: string[] },
  /** The turn that is ending, and who takes the message in a room without a lead. */
  ending: { turnId: string; agentId: string } | null,
  now: string,
): { agentId: string; drafts: DomainEventDraft[] } | null {
  if (jobState(sqlite, job.id, ending?.turnId ?? '') === 'working') return null
  const open = sqlite
    .prepare("SELECT 1 FROM exchanges WHERE job_id = ? AND state NOT IN ('done', 'stopped')")
    .get(job.id)
  if (open) return null
  const last = jobReadUpTo(sqlite, job.id)
  if (!last) return null
  const unread = postedAfter(sqlite, job.id, last).flatMap((id) => {
    const row = sqlite
      .prepare(
        `SELECT * FROM messages WHERE id = ? AND NOT EXISTS (
           SELECT 1 FROM message_runs t WHERE t.job_id = messages.job_id AND t.parent_message_id = messages.id)`,
      )
      .get(id)
    const message = row === undefined ? null : messageFromRow(row)
    if (!message || message.editedBy) return []
    const text = agentText(message.parts)
    const { command } = parseMessage(text, job.agents)
    if (command?.kind === 'model') return [{ id, text: command.message }]
    // `/assign` and `/routine` did their work when they were sent.
    return command ? [] : [{ id, text }]
  })
  // The newest is the instruction; the ones before it are in the job's messages that the turn is given.
  const newest = unread.at(-1)
  if (!newest) return null
  const room = sqlite.prepare('SELECT lead_agent_id FROM rooms WHERE id = ?').get(job.roomId) as
    { lead_agent_id: string | null } | undefined
  const agentId = [room?.lead_agent_id, ending?.agentId].find(
    (id) => id != null && agentAdmits(sqlite, id),
  )
  if (!agentId) return null
  reserveMessageRun(
    sqlite,
    {
      ...{ parentMessageId: newest.id, roomId: job.roomId, agentId, chainId: newest.id, hop: 0 },
      ...{ input: newest.text, agents: job.agents },
    },
    now,
  )
  return {
    agentId,
    drafts: [
      ...updateJob(sqlite, job.id, { holder: agentId, state: 'working' }, now),
      ...createBrief(sqlite, { id: newest.id, roomId: job.roomId, text: newest.text }, now),
    ],
  }
}
