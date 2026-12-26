import type { AppNotice, AppStanding, PhoneSettings, StreamEvent } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { nameOf } from '../../domain/plain-names.ts'
import { isOldReview, lineOf, saidOf, waitingRows } from '../../domain/what-waits.ts'
import type { DeepReadonly } from '../../hub/ingest.ts'
import type { Phone } from '../store.ts'
import { isQuiet } from './quiet.ts'
import { shownChat } from './shown-chats.ts'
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

/** Pauses, code and workflows. Told again when something else about them changes, with the same id. */
export function otherNotices(
  sqlite: DatabaseSync,
  event: DeepReadonly<StreamEvent>,
  settingsNow: () => PhoneSettings | undefined,
  now: number,
): AppNotice[] {
  const { type } = event
  if (type !== 'exchange.upserted' && type !== 'orchestration.upserted' && type !== 'code.ask.updated') return [] // prettier-ignore
  const { id } = event.data
  const isOf = ({ what, id: of }: { what: string; id: string }) =>
    type === 'exchange.upserted'
      ? what === 'pause' && of === id
      : type === 'code.ask.updated'
        ? what === 'code' && of === id
        : (what === 'gate' && of.startsWith(`${id}:`)) || (what === 'stopped' && of === id)
  const settings = settingsNow()
  if (!settings?.waits) return []
  return waitingRows(sqlite, '')
    .filter(isOf)
    .map((row) => ({
      ...{ id: row.origin, kind: 'waits', about: { what: 'other', id: row.origin } },
      title: saidOf(row.what, nameOf(sqlite, row.agent_id)),
      text: settings.hideDetails
        ? null
        : lineOf(sqlite, { ...row, room_id: shownChat(sqlite, row.room_id) }),
      ...{ quiet: isQuiet(settings, now), at: event.ts },
    }))
}
