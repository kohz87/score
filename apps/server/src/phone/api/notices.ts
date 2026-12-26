import {
  AppNoticeSchema,
  taskNeedsPerson,
  type AppNotice,
  type PhoneSettings,
  type StreamEvent,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { readApprovalRow } from '../../domain/approval-store.ts'
import { chatName, nameOf } from '../../domain/plain-names.ts'
import { readQuestionRow } from '../../domain/questions.ts'
import { messageFromRow } from '../../domain/rooms.ts'
import { readProjectedTask } from '../../domain/tasks.ts'
import { isOldReview, saidOf } from '../../domain/what-waits.ts'
import type { DeepReadonly } from '../../hub/ingest.ts'
import { isQuiet } from './quiet.ts'
import { needIdOf, whatOf } from './task-view.ts'

// Which event is a notification for this phone (decision 232). Made from the event and from what stands now: a phone that comes back
// after a day isn't told of a question that was answered meanwhile. The same thing always has the same id, so a phone shows it once.

const TEXT_MAX = 160
/** A task that is done changes later too: its result is opened, or another one is made to wait for it. That is no news. */
const NEWS_MS = 60_000
const isNews = (event: DeepReadonly<StreamEvent>, completedAt: string | null | undefined) =>
  !completedAt || Date.parse(event.ts) - Date.parse(completedAt) <= NEWS_MS
const short = (text: string) => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length <= TEXT_MAX ? line : `${line.slice(0, TEXT_MAX - 1).replace(/[\uD800-\uDBFF]$/, '')}…` // prettier-ignore
}
type Found = Pick<AppNotice, 'id' | 'kind' | 'title' | 'about'> & {
  text: string
  /** The title when the person hides details; without one the title tells none. */
  plain?: string
  answers?: string[]
}
/** As many and as long as a notification has room for. */
const readyOf = (options: readonly string[], many: boolean): { answers?: string[] } =>
  many ||
  options.length === 0 ||
  options.length > 3 ||
  options.some((one) => one.length > 40 || /\s{2}|[\p{C}\p{Zl}\p{Zp}]/u.test(one))
    ? {}
    : { answers: [...options] }

function found(sqlite: DatabaseSync, event: DeepReadonly<StreamEvent>): Found | null {
  switch (event.type) {
    case 'approval.requested':
    case 'approval.updated': {
      const { id, title, agentId } = event.data
      const row = readApprovalRow(sqlite, id)
      if (!row?.visible || row.phase !== 'human_pending' || row.status !== 'pending') return null
      return {
        ...{ id: `approval:${id}`, kind: 'waits', about: { what: 'approval', id } },
        ...{ title: `${nameOf(sqlite, agentId)} needs your approval`, text: title },
      }
    }
    case 'question.requested': {
      const { id, question, agentId, options, multiSelect } = event.data
      if (readQuestionRow(sqlite, id)?.status !== 'pending') return null
      return {
        ...{ id: `question:${id}`, kind: 'waits', about: { what: 'question', id } },
        ...{ title: `${nameOf(sqlite, agentId)} asks you something`, text: question },
        ...readyOf(options, multiSelect),
      }
    }
    case 'task.upserted': {
      const { id } = event.data
      const task = readProjectedTask(sqlite, id)
      // Told of what it is now, once for each time it came to that.
      if (!task || task.hermesStatus !== event.data.hermesStatus) return null
      if (task.need?.kind !== event.data.need?.kind) return null
      const at = task.completedAt ?? task.updatedAt
      const about = { what: 'task' as const, id }
      const who = nameOf(sqlite, task.assignee)
      if (task.hermesStatus === 'done')
        return !isNews(event, task.completedAt) ? null : { ...{ id: `done:${id}:${at}`, kind: 'done', about }, title: `${who} is done`, text: task.title } // prettier-ignore
      // What waits is what the board and the bell count. An approval on it has a notice of its own, and isn't in this picture.
      if (
        task.hermesStatus === 'archived' ||
        !taskNeedsPerson(task) ||
        isOldReview(sqlite, task.id)
      )
        return null
      return {
        ...{ id: needIdOf(sqlite, task), kind: 'waits', about, text: task.title },
        title: saidOf(whatOf(task), who),
      }
    }
    case 'message.created':
    case 'message.completed': {
      if ('streaming' in event.data && event.data.streaming) return null
      const { roomId } = event.data
      const messageId = 'id' in event.data ? event.data.id : event.data.messageId
      const row = sqlite.prepare('SELECT * FROM messages WHERE id = ? AND deleted_at IS NULL').get(messageId) // prettier-ignore
      if (row === undefined) return null
      const { author, parts, streaming } = messageFromRow(row)
      const told = parts.some((part) => part.kind === 'text' && part.toTelegram)
      const said = parts.flatMap((part) => (part.kind === 'text' ? [part.text] : [])).join(' ')
      if (author.kind !== 'agent' || streaming || !said.trim()) return null
      const who = nameOf(sqlite, author.agentId)
      return {
        // What it wrote because the person asked for it: `person.tell` alone makes such a message, by its own rules (decision 231).
        ...{ id: `message:${messageId}`, kind: told ? 'told' : 'message' },
        ...{ about: { what: 'chat', id: roomId }, text: said },
        title: `${who} in ${chatName(sqlite, roomId)}`,
        plain: told ? `${who} wrote to you` : `${who} wrote something`,
      }
    }
    default:
      return null
  }
}

/** `told` has no switch here: the person asked for it, and who may write at all is chosen once, in Settings. Quiet hours hold. */
const WANTED = { waits: 'waits', done: 'done', message: 'messages', told: null } as const
/** Null: nothing to tell, or the person doesn't want to hear of it on this phone. */
export function noticeOf(
  sqlite: DatabaseSync,
  event: DeepReadonly<StreamEvent>,
  /** Asked only when there is something to tell; most events are pieces of a text. */
  settingsNow: () => PhoneSettings | undefined,
  now: number,
): AppNotice | null {
  const one = found(sqlite, event)
  const settings = one && settingsNow()
  const wanted = one && WANTED[one.kind]
  if (!one || !settings || (wanted && !settings[wanted])) return null
  const { plain = one.title, answers, ...told } = one
  return AppNoticeSchema.parse({
    ...told,
    title: settings.hideDetails ? plain : one.title,
    text: settings.hideDetails ? null : short(one.text),
    ...{ quiet: isQuiet(settings, now), at: event.ts },
    ...(answers && !settings.hideDetails ? { answers } : {}),
  })
}
