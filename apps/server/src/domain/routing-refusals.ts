import type { DatabaseSync } from 'node:sqlite'
import { HttpError } from '../errors.ts'
import type { Ingest } from '../hub/ingest.ts'
import { isSuccessorSession, retireSession } from './job-sessions.ts'
import { failMessageRun, retryReply, type MessageRun } from './message-runs.ts'

/** A refusal may carry the sentence the room should show (a coding CLI that is missing or untested). */
function refusalNotice(error: HttpError): string | undefined {
  const notice = (error.details as { notice?: unknown } | undefined)?.notice
  return typeof notice === 'string' ? notice : undefined
}

/** Ends a turn that was refused for good and says so in the room. False: the error may pass, the turn stays queued. */
export async function settleRefusal(
  ingest: Pick<Ingest, 'submit'>,
  job: MessageRun,
  sessionId: string | undefined,
  error: unknown,
): Promise<boolean> {
  // Hermes 0.22.5 refuses a deleted session id for good (decision 128): the turn fails with a plain notice, the
  // agent continues in a successor session, and a reply to the person is sent again there once.
  if (error instanceof HttpError && error.code === 'session_deleted' && sessionId) {
    const refused = sessionId
    await ingest.submit({
      source: 'routing',
      identity: `session-deleted:${job.turn_id}`,
      apply: ({ sqlite, now }) => {
        // Only the first refusal retries: a successor refused again just gets the notice (no loop).
        const first = !isSuccessorSession(sqlite, job.agent_id, refused)
        retireSession(sqlite, job.agent_id, refused, now)
        const drafts = failMessageRun(
          sqlite,
          job.turn_id,
          'session_deleted',
          now,
          'My earlier conversation for this room was deleted in Hermes, so I’m starting a fresh one here. I won’t remember what was said before it.',
        )
        const retry = first ? sessionRetryable(sqlite, job.turn_id) : null
        // Best effort: a retry the room can't take now (paused, already answering) leaves the notice and the
        // person's own Retry; it must not undo the successor or the notice.
        if (retry)
          try {
            retryReply(
              sqlite,
              retry.roomId,
              retry.messageId,
              `session-deleted:${job.turn_id}`,
              now,
              // The notice that the agent starts afresh must stay in view, not behind a newer version.
              { group: false },
            )
          } catch (error) {
            if (!(error instanceof HttpError)) throw error
          }
        return drafts
      },
    })
    return true
  }
  // A permanent refusal (unknown or unserved agent, invalid input) would otherwise be retried every 10 s
  // forever: fail the turn once and tell the room. Transient errors keep retrying.
  if (
    error instanceof HttpError &&
    error.status >= 400 &&
    error.status < 500 &&
    ![408, 409, 429].includes(error.status)
  ) {
    await ingest.submit({
      source: 'routing',
      identity: `failed:${job.turn_id}`,
      apply: ({ sqlite, now }) =>
        failMessageRun(sqlite, job.turn_id, error.code, now, refusalNotice(error)),
    })
    return true
  }
  return false
}

/** A reply to the person's own message (not a hand-off, orchestration or other purpose turn): sent again once. */
function sessionRetryable(
  sqlite: DatabaseSync,
  turnId: string,
): { roomId: string; messageId: string } | null {
  const row = sqlite
    .prepare(
      `SELECT room_id, message_id, hop, from_agent_id, purpose, orchestration_attempt_id
       FROM message_runs WHERE turn_id = ?`,
    )
    .get(turnId) as
    | {
        room_id: string
        message_id: string
        hop: number
        from_agent_id: string | null
        purpose: string | null
        orchestration_attempt_id: string | null
      }
    | undefined
  if (!row || row.hop !== 0 || row.from_agent_id || row.purpose || row.orchestration_attempt_id)
    return null
  return { roomId: row.room_id, messageId: row.message_id }
}
