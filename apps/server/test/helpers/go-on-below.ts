import type { DatabaseSync } from 'node:sqlite'
import { appendRunMessage, MessageRunSchema } from '../../src/domain/message-runs.ts'
import { goOnBelow } from '../../src/domain/reply-split.ts'
import type { DomainEventDraft } from '../../src/hub/ingest.ts'

/** The run says something, and what it writes from now on stands in a new message, as after it read one. Gives that message's id. */
export function sayAndGoOn(sqlite: DatabaseSync, runId: string, words: string, now: string) {
  const row = () =>
    MessageRunSchema.parse(sqlite.prepare('SELECT * FROM message_runs WHERE run_id = ?').get(runId))
  const drafts: DomainEventDraft[] = [
    ...(words ? appendRunMessage(sqlite, runId, words, now, { whole: true }) : []),
    ...goOnBelow(sqlite, row(), now),
  ]
  return { drafts, id: row().message_id }
}
