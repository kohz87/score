import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { HttpError } from '../../errors.ts'
import { mainAgent } from '../main-agent/main.ts'
import { asOne, stillSays, typedNote, type TypedKind } from './typed.ts'
import type { Says } from './words.ts'

// Whether an agent may write to the person outside Score now (decision 231). The model's word counts for nothing here: what
// counts is the turn that calls, and what the person themselves typed for it (`typed.ts`), never what stands under their name.

/** "Tell me on Telegram when it is done", then "yes, that one": their last words in the chat count, too. */
const LAST = 3

const TurnSchema = z.object({
  turnId: z.string(),
  chainId: z.string(),
  roomId: z.string(),
  jobId: z.string().nullable(),
})
type Turn = z.infer<typeof TurnSchema>
export interface TellingTurn {
  agentId: string
  turnId: string
  roomId: string
  jobId: string | null
}

const Ids = z.array(z.object({ id: z.string() }))
const idsOf = (rows: unknown[]): string[] => Ids.parse(rows).map(({ id }) => id)
const THEIRS = "m.author_kind = 'you' AND m.deleted_at IS NULL"

interface Said {
  says: Says
  at: string
}
function said(sqlite: DatabaseSync, kind: TypedKind, id: string, text?: string): Said[] {
  const note = typedNote(sqlite, kind, id)
  const says = note && (text === undefined ? note.says : stillSays(note, text))
  return says ? [{ says, at: note!.at }] : []
}
const saidIn = (sqlite: DatabaseSync, messageId: string): Said[] =>
  sqlite.prepare(`SELECT 1 FROM messages m WHERE m.id = ? AND ${THEIRS}`).get(messageId)
    ? said(sqlite, 'message', messageId)
    : []

const OwnerRow = z.object({ id: z.string(), title: z.string(), body: z.string() })
/** Of the task or the repeating job that this message began. */
function saidForWork(sqlite: DatabaseSync, messageId: string): { said: Said[]; from: string[] } {
  const task = OwnerRow.optional().parse(
    // Also by the opening of an earlier try: what came of work it gave out then is told under that one.
    sqlite
      .prepare(
        `SELECT id, title, body FROM score_tasks WHERE message_id = ?1
           OR id = (SELECT task_id FROM task_openings WHERE message_id = ?1) LIMIT 1`,
      )
      .get(messageId),
  )
  const jobs = z.array(OwnerRow).parse(
    sqlite
      .prepare(
        `SELECT j.id, j.title, j.prompt AS body FROM score_fires f JOIN score_repeating j ON j.id = f.repeating_id
         WHERE f.message_id = ?`,
      )
      .all(messageId),
  )
  const ofJobs = jobs.flatMap(({ id, title, body }) => said(sqlite, 'job', id, asOne(title, body)))
  if (!task) return { said: ofJobs, from: [] }
  // The main agent gave it out for a message of the person: what they wrote there still counts.
  const from = idsOf(
    sqlite.prepare('SELECT chain_id AS id FROM passed_tasks WHERE task_id = ?').all(task.id),
  )
  return {
    said: [
      ...ofJobs,
      ...said(sqlite, 'task', task.id, asOne(task.title, task.body)),
      ...said(sqlite, 'change', task.id),
      ...from.flatMap((id) => saidIn(sqlite, id)),
    ],
    from,
  }
}

/** Every word of theirs about it in this chat, and in the one that the work was given out from. */
const RowsOfNos = z.array(z.object({ says: z.enum(['yes', 'no']), at: z.string() }))
const saidInChats = (sqlite: DatabaseSync, jobId: string | null, from: readonly string[]): Said[] =>
  RowsOfNos.parse(
    sqlite
      .prepare(
        `SELECT w.says, w.at FROM messages m JOIN typed_words w ON w.kind = 'message' AND w.id = m.id
         WHERE ${THEIRS} AND m.job_id IN (SELECT ?1 UNION SELECT job_id FROM messages WHERE id IN (SELECT value FROM json_each(?2)))`,
      )
      .all(jobId, JSON.stringify(from)),
  )
/** The newest; of two at the same time the no. */
const newest = (all: readonly Said[]): Says | null =>
  [...all].sort((a, b) =>
    a.at === b.at ? Number(b.says === 'no') - Number(a.says === 'no') : a.at < b.at ? 1 : -1,
  )[0]?.says ?? null

/**
 * What the person said about Telegram for this turn: the newest of their own texts that names it decides. A no counts from
 * anywhere in the chat; a yes only from the message, task or job behind this turn, or from their last words.
 */
export function personSaid(sqlite: DatabaseSync, { turnId, chainId, jobId }: Turn): Says | null {
  const answered = idsOf(
    sqlite.prepare('SELECT message_id AS id FROM turn_messages WHERE turn_id = ?').all(turnId),
  )
  const last = idsOf(
    sqlite
      .prepare(
        `SELECT m.id FROM messages m WHERE m.job_id = ? AND ${THEIRS}
           AND EXISTS (SELECT 1 FROM turn_messages g WHERE g.message_id = m.id)
         ORDER BY m.created_at DESC, m.rowid DESC LIMIT ${LAST}`,
      )
      .all(jobId),
  )
  const work = saidForWork(sqlite, chainId)
  const here = [
    ...work.said,
    ...[...new Set([chainId, ...answered, ...last])].flatMap((id) => saidIn(sqlite, id)),
  ]
  if (newest([...here, ...saidInChats(sqlite, jobId, work.from)]) === 'no') return 'no'
  return newest(here)
}

/** The open turns of the agent, or the one of this run. A look around is none: it answers nobody. */
function turnsOf(sqlite: DatabaseSync, agentId: string, runId: string | null): Turn[] {
  return z.array(TurnSchema).parse(
    sqlite
      .prepare(
        `SELECT turn_id AS turnId, chain_id AS chainId, room_id AS roomId, job_id AS jobId FROM message_runs
         WHERE agent_id = ?1 AND state = 'active' AND purpose IS NULL AND stop_requested_at IS NULL
           AND (?2 IS NULL OR run_id = ?2)
           AND NOT EXISTS (SELECT 1 FROM home_looks l WHERE l.run_id = message_runs.run_id)`,
      )
      .all(agentId, runId),
  )
}
const mayUnasked = (sqlite: DatabaseSync, agentId: string): boolean =>
  mainAgent(sqlite)?.agentId === agentId

/** Whether the tool is worth showing to it in this turn. */
export const mayTell = (
  sqlite: DatabaseSync,
  { agentId, runId }: { agentId: string; runId: string },
): boolean =>
  turnsOf(sqlite, agentId, runId).some(
    // After a no the main agent still sees the tool: its refusal says why.
    (turn) => mayUnasked(sqlite, agentId) || personSaid(sqlite, turn) === 'yes',
  )

/** The turn that this is said in. An agent that calls from outside names no run (`null`), so it must be clear which one it is. */
export function tellingTurn(
  sqlite: DatabaseSync,
  { agentId, runId }: { agentId: string; runId: string | null },
): TellingTurn {
  const turns = turnsOf(sqlite, agentId, runId)
  if (turns.length === 0)
    throw new HttpError(409, 'no_turn', 'You can write to the person only while you answer them.')
  const unasked = mayUnasked(sqlite, agentId)
  const heard = turns.map((turn) => ({ turn, says: personSaid(sqlite, turn) }))
  const asked = heard.flatMap(({ turn, says }) =>
    says === 'yes' || (unasked && says === null) ? [turn] : [],
  )
  const [first] = asked
  if (!first && heard.some(({ says }) => says === 'no'))
    throw new HttpError(
      403,
      'said_no',
      'The person said not to use Telegram for this. Nothing was sent, and nothing goes there until they ask for it again in their own words. Say it in your reply.',
    )
  if (!first)
    throw new HttpError(
      403,
      'not_asked',
      'The person didn’t ask for a message on Telegram here. Say it in your reply.',
    )
  if (asked.some(({ roomId, jobId }) => roomId !== first.roomId || jobId !== first.jobId))
    throw new HttpError(
      409,
      'conflict',
      'You work in more than one chat now, so Score can’t tell which one this is for. Say it in your reply.',
    )
  const { turnId, roomId, jobId } = first
  return { agentId, turnId, roomId, jobId }
}
