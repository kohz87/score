import type { DatabaseSync } from 'node:sqlite'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { closeIfAnswered } from '../triggers/close-when-answered.ts'
import { closeWork } from '../work/close-work.ts'

/** The chat of a task, a schedule or a trigger stayed open for its goal. That has ended, so it closes as it would have before. */
export const closeChatAfter = (
  sqlite: DatabaseSync,
  jobId: string,
  now: string,
): DomainEventDraft[] => [
  ...closeWork(sqlite, jobId, now),
  ...closeIfAnswered(sqlite, jobId, '', now),
]
