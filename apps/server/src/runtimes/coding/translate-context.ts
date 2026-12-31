import type { DatabaseSync } from 'node:sqlite'
import { noteShortened, noteSize, noteSummary, noteWindow } from '../../domain/coding-context.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import type { RunTranslation } from './translate-types.ts'
import type { CodingEvent } from './types.ts'

/** What the program told of its chat. A step of an orchestration has none: nobody goes on with it. */
export function contextDrafts(
  sqlite: DatabaseSync,
  { jobId, agentId, runId, owned }: RunTranslation,
  event: CodingEvent,
  now: string,
): DomainEventDraft[] {
  if (jobId === null || owned) return []
  const of = { jobId, agentId, runId, now }
  switch (event.kind) {
    case 'size':
      return noteSize(sqlite, of, event)
    case 'window':
      return noteWindow(sqlite, of, event.tokens)
    case 'shortened':
      return noteShortened(sqlite, of, event)
    case 'summary':
      return noteSummary(sqlite, of, event.text)
    default:
      return []
  }
}
