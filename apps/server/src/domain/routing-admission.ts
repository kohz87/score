import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { actsInProcess, isCodingId } from '../engines/engine-of.ts'
import type { Ingest } from '../hub/ingest.ts'
import { changeRecap } from './engine-change/points.ts'
import { jobRunInput } from './exchanges/context.ts'
import { goalsTold } from './goals/told-in-chat.ts'
import { usesRoomSession } from './job-sessions.ts'
import { roomRunInput, type MessageRun } from './message-runs.ts'
import { toldOfOutsiders } from './not-in-room.ts'
import { continuationFor, markSummarySent } from './outside-sessions.ts'
import { joinsRooms } from './room-agents.ts'
import { messagesOf } from './turn-messages.ts'

// What a turn starts with: its input, its pictures and how its room routes.

export async function freezeInput(ingest: Pick<Ingest, 'submit'>, job: MessageRun): Promise<void> {
  // Freeze the admission context once: a crash retry must match the adapter's intent payload.
  await ingest.submit({
    source: 'routing',
    identity: `input:${job.turn_id}`,
    apply: ({ sqlite }) => {
      if (job.admission_input !== null) return []
      // A room that routes with exchanges gives the turn its job's context and how to act (PLAN 11.1b). A
      // plan-first turn only proposes a plan, so it gets the room's context and no actions.
      let input =
        exchangesRoom(sqlite, job.room_id) && !job.plan_first
          ? jobRunInput(sqlite, job, {
              coding: isCodingId(sqlite, job.agent_id),
              actions: joinsRooms(sqlite, job.agent_id),
              inProcess: actsInProcess(sqlite, job.agent_id),
            })
          : roomRunInput(
              sqlite,
              job.room_id,
              job.input,
              job.parent_message_id,
              job.job_id,
              job.alternative_of,
            )
      const told = toldOfOutsiders(sqlite, job)
      if (told) input = `${input}\n\n${told}`
      // An imported room whose Hermes session could not be continued: the first turn carries a recap (PLAN 5.26).
      // Only the job that runs in the room's own session continues it.
      const continuation = continuationFor(sqlite, job.room_id, job.agent_id)
      if (continuation.summaryTurn && continuation.summary && usesRoomSession(sqlite, job.job_id)) {
        input = `${input}\n\n${continuation.summary}`
        markSummarySent(sqlite, job.room_id, job.agent_id)
      }
      // The same after a change of engine (RT.R3-13): no engine can read what another one remembers.
      const recap = changeRecap(sqlite, job)
      if (recap) input = `${input}\n\n${recap}`
      const goals = goalsTold(sqlite, job)
      if (goals) input = `${input}\n\n${goals}`
      sqlite
        .prepare(
          'UPDATE message_runs SET admission_input = ? WHERE turn_id = ? AND admission_input IS NULL',
        )
        .run(input, job.turn_id)
      return []
    },
  })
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
