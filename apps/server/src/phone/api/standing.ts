import type { AppNotice, AppStanding, PhoneSettings, StreamEvent } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { needsElsewhere, type NeedElsewhere } from '../../domain/needs-elsewhere.ts'
import { isOldReview } from '../../domain/what-waits.ts'
import type { DeepReadonly } from '../../hub/ingest.ts'
import type { Phone } from '../store.ts'
import { isQuiet } from './quiet.ts'
import { isChatShown } from './shown-chats.ts'
import { waitingOf, type WaitingDeps } from './waiting.ts'

// What a phone in the pocket needs beside `notices.ts` (decision 232): which of its notifications still stand, and a notification for
// what only Score's pages can answer.

type Standing = AppStanding['items'][number]
/** The same id as the notice of it. An approval and a question have one of their own; the others are called after their wait. */
function standingOne(item: ReturnType<typeof waitingOf>[number]): Standing {
  if (item.kind !== 'other')
    return { id: `${item.kind}:${item.id}`, about: { what: item.kind, id: item.id } }
  const about = item.taskId
    ? { what: 'task' as const, id: item.taskId }
    : { what: 'other' as const, id: item.id }
  return { id: item.id, about }
}

/** Exactly what the bell of this phone shows, so a notification is there as long as its card. */
export function standingOf(sqlite: DatabaseSync, deps: WaitingDeps, phone: Phone): AppStanding {
  const { settings } = phone
  const items = settings.waits ? waitingOf(sqlite, deps, phone).map(standingOne) : []
  return {
    // No notice was ever sent of those.
    items: items.filter(({ about }) => about.what !== 'task' || !isOldReview(sqlite, about.id)),
    quiet: isQuiet(settings, deps.clock()),
  }
}

/** Which of them an event may have begun; null: none. What it is about, or everything of that kind. */
function begunBy(
  event: DeepReadonly<StreamEvent>,
): { from: NeedElsewhere['from']; of: string | null } | null {
  switch (event.type) {
    case 'exchange.upserted':
      return { from: 'pause', of: event.data.id }
    case 'goal.changed':
      return { from: 'goal', of: event.data.id }
    case 'code.ask.updated':
      return { from: 'code', of: event.data.id }
    case 'orchestration.upserted':
    case 'workflow.run.upserted':
      return { from: 'run', of: event.data.id }
    case 'job.upserted':
      // Only one that a trigger began has a report.
      return event.data.reportBack ? { from: 'report', of: event.data.id } : null
    case 'connector.updated':
      return { from: 'connector', of: null }
    case 'orchestration.fence.updated':
      return { from: 'fence', of: null }
    default:
      return null
  }
}
export const mayWaitElsewhere = (event: DeepReadonly<StreamEvent>): boolean =>
  begunBy(event) !== null

/** What only Score's pages can answer. Told again when something else about it changes, with the same id. */
export function otherNotices(
  sqlite: DatabaseSync,
  deps: Pick<WaitingDeps, 'programOf'>,
  event: DeepReadonly<StreamEvent>,
  settingsNow: () => PhoneSettings | undefined,
  now: number,
): AppNotice[] {
  const begun = begunBy(event)
  const settings = begun && settingsNow()
  if (!settings?.waits) return []
  return needsElsewhere(sqlite, deps.programOf, [begun!.from])
    .filter(({ from, of }) => from === begun!.from && (begun!.of === null || of === begun!.of))
    .map(({ id, roomId, title, text, where, plain }) => ({
      ...{ id, kind: 'waits', about: { what: 'other', id } },
      title: settings.hideDetails && plain ? plain : title,
      // The name of a chat that this phone doesn't see isn't told.
      text: settings.hideDetails
        ? null
        : (where ?? (roomId !== null && isChatShown(sqlite, roomId) ? text : `${title}.`)),
      ...{ quiet: isQuiet(settings, now), at: event.ts },
    }))
}
