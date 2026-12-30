import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { actsInProcess, isCodingId } from '../engines/engine-of.ts'
import type { Ingest } from '../hub/ingest.ts'
import { changeRecap, hasRecap } from './engine-change/points.ts'
import { jobRunInput, lastReply } from './exchanges/context.ts'
import { goalsTold } from './goals/told-in-chat.ts'
import { usesRoomSession } from './job-sessions.ts'
import { MessageRunSchema, roomRunInput, type MessageRun } from './message-runs.ts'
import { toldOfOutsiders } from './not-in-room.ts'
import { continuationFor, markSummarySent } from './outside-sessions.ts'
import { joinsRooms } from './room-agents.ts'
import { messagesOf } from './turn-messages.ts'
import { earlierPictures, withEarlierFiles } from './turn-pictures.ts'

// What a turn starts with: its input, its pictures and how its room routes.

export async function freezeInput(ingest: Pick<Ingest, 'submit'>, job: MessageRun): Promise<void> {
  // Freeze the admission context once: a crash retry must match the adapter's intent payload.
  await ingest.submit({
    source: 'routing',
    identity: `input:${job.turn_id}`,
    apply: ({ sqlite }) => {
      if (job.admission_input !== null) return []
      const { input, summarised } = turnInput(sqlite, job)
      if (summarised) markSummarySent(sqlite, job.room_id, job.agent_id)
      sqlite
        .prepare(
          'UPDATE message_runs SET admission_input = ? WHERE turn_id = ? AND admission_input IS NULL',
        )
        .run(input, job.turn_id)
      return []
    },
  })
}

/** `fresh`: for a program that has lost its session, which is told the chat again. */
function turnInput(
  sqlite: DatabaseSync,
  job: MessageRun,
  fresh = false,
): { input: string; summarised: boolean } {
  // A room that routes with exchanges gives the turn its job's context and how to act (PLAN 11.1b). A
  // plan-first turn only proposes a plan, so it gets the room's context and no actions.
  let input =
    exchangesRoom(sqlite, job.room_id) && !job.plan_first
      ? jobRunInput(sqlite, job, {
          coding: isCodingId(sqlite, job.agent_id),
          actions: joinsRooms(sqlite, job.agent_id),
          inProcess: actsInProcess(sqlite, job.agent_id),
          fresh,
        })
      : roomRunInput(
          sqlite,
          job.room_id,
          job.input,
          job.parent_message_id,
          job.job_id,
          job.alternative_of,
          isCodingId(sqlite, job.agent_id) ? earlierPictures(sqlite, job) : undefined,
        )
  if (!isCodingId(sqlite, job.agent_id)) input = withEarlierFiles(sqlite, job, input, job.input)
  const told = toldOfOutsiders(sqlite, job)
  if (told) input = `${input}\n\n${told}`
  // An imported room whose Hermes session could not be continued: the first turn carries a recap (PLAN 5.26).
  // Only the job that runs in the room's own session continues it.
  const continuation = continuationFor(sqlite, job.room_id, job.agent_id)
  const summarised =
    continuation.summaryTurn && Boolean(continuation.summary) && usesRoomSession(sqlite, job.job_id)
  if (summarised) input = `${input}\n\n${continuation.summary}`
  // The same after a change of engine (RT.R3-13): no engine can read what another one remembers.
  const recap = changeRecap(sqlite, job)
  if (recap) input = `${input}\n\n${recap}`
  const goals = goalsTold(sqlite, job)
  if (goals) input = `${input}\n\n${goals}`
  return { input, summarised }
}

/**
 * What a program is given that begins without the session of its earlier turns in this job: the session is gone, or belongs to
 * another folder. The stored input only tells what came since its last turn, so the chat is told again, as to one that is new
 * there (RF-6). As stored when there was no such turn, or when it already tells of the time before.
 */
export function inputWithoutSession(sqlite: DatabaseSync, turnId: string, stored: string): string {
  const row = sqlite.prepare('SELECT * FROM message_runs WHERE turn_id = ?').get(turnId)
  if (row === undefined) return stored
  const turn = MessageRunSchema.parse(row)
  if (turn.admission_input !== stored || !turn.job_id || !lastReply(sqlite, turn, turn.job_id))
    return stored
  return hasRecap(stored) ? stored : turnInput(sqlite, turn, true).input
}

// Only the person's own message carries images; hand-offs between agents send none.
export const imageIds = (sqlite: DatabaseSync, turn: MessageRun): string[] =>
  turn.hop === 0 ? messagesOf(sqlite, turn).flatMap((id) => imagesIn(sqlite, id)) : []

function imagesIn(sqlite: DatabaseSync, messageId: string): string[] {
  const row = sqlite.prepare('SELECT parts FROM messages WHERE id = ?').get(messageId)
  const parts = z
    .object({ parts: z.string() })
    .transform((value) => JSON.parse(value.parts) as unknown)
    .pipe(z.array(z.object({ kind: z.string(), mediaId: z.string().optional() }).loose()))
    .safeParse(row)
  if (!parts.success) return []
  return parts.data.flatMap((part) => (part.kind === 'image' && part.mediaId ? [part.mediaId] : []))
}

export function exchangesRoom(sqlite: DatabaseSync, roomId: string): boolean {
  const row = sqlite.prepare('SELECT routing FROM rooms WHERE id = ?').get(roomId) as
    { routing: string } | undefined
  return row?.routing === 'exchanges'
}
