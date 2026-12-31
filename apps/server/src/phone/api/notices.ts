import {
  AppNoticeSchema,
  taskNeedsPerson,
  type AppNotice,
  type PhoneSettings,
  type StreamEvent,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { readApprovalRow } from '../../domain/approval-store.ts'
import { findGoal } from '../../domain/goals/store.ts'
import { chatName, nameOf } from '../../domain/plain-names.ts'
import { readQuestionRow } from '../../domain/questions.ts'
import { plainReply } from '../../domain/exchanges/plain-reply.ts'
import { messageFromRow } from '../../domain/rooms.ts'
import { saidReply } from '../../domain/said-reply.ts'
import { readProjectedTask } from '../../domain/tasks.ts'
import { withoutSteps } from '../../domain/work-status/answer-text.ts'
import { isOldReview, lineOf, saidOf, waitingRows } from '../../domain/what-waits.ts'
import type { DeepReadonly } from '../../hub/ingest.ts'
import { isQuiet } from './quiet.ts'
import { needIdOf, whatOf } from './task-view.ts'

// Which event is a notification for this phone (decision 232). Made from the event and from what stands now: a phone that comes back
// after a day isn't told of a question that was answered meanwhile. The same thing always has the same id, so a phone shows it once.

const TEXT_MAX = 160
const STEPS_ONLY = 'Its steps are in Score.'
/** A task that is done changes later too: its result is opened, or another one is made to wait for it. That is no news. */
const NEWS_MS = 60_000
const isNews = (event: DeepReadonly<StreamEvent>, completedAt: string | null | undefined) =>
  !completedAt || Date.parse(event.ts) - Date.parse(completedAt) <= NEWS_MS
/** In one line; `cut`: not all of it. */
const short = (text: string): { text: string; cut?: true } => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length <= TEXT_MAX ? { text: line } : { text: `${line.slice(0, TEXT_MAX - 1).replace(/[\uD800-\uDBFF]$/, '')}…`, cut: true } // prettier-ignore
}
type Found = Pick<AppNotice, 'id' | 'kind' | 'title' | 'about'> & {
  /** The title tells no detail: it stays on a locked phone, and with "Hide details". */
  text: string
  answers?: string[]
}
const isRoom = (sqlite: DatabaseSync, id: string) =>
  sqlite.prepare("SELECT 1 FROM rooms WHERE id = ? AND kind != 'direct'").get(id) !== undefined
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
    case 'goal.changed': {
      // One that waits is told with what else only Score's pages can answer (`standing.ts`).
      const { id, roomId } = event.data
      const row = waitingRows(sqlite, '').find((one) => one.what === 'goal_over' && one.id === id)
      if (!row || !isNews(event, findGoal(sqlite, id)?.ended_at)) return null
      return {
        ...{ id: `goal:${id}`, kind: 'done', about: { what: 'chat', id: roomId } },
        ...{ title: saidOf('goal_over', nameOf(sqlite, row.agent_id)), text: lineOf(sqlite, row) },
      }
    }
    case 'message.created':
    case 'message.completed': {
      if ('streaming' in event.data && event.data.streaming) return null
      // Its agent is still at it, further down.
      if ('goesOn' in event.data && event.data.goesOn) return null
      const { roomId } = event.data
      const messageId = 'id' in event.data ? event.data.id : event.data.messageId
      const row = sqlite.prepare('SELECT * FROM messages WHERE id = ? AND deleted_at IS NULL').get(messageId) // prettier-ignore
      if (row === undefined) return null
      const { author, parts, streaming } = messageFromRow(row)
      const told = parts.some((part) => part.kind === 'text' && part.toTelegram)
      const wordsOf = (all: typeof parts) =>
        all.flatMap((part) => (part.kind === 'text' ? [plainReply(part.text)] : [])).join(' ')
      // Nothing may follow the last message that was read: then what stands above it is the reply.
      const own = wordsOf(parts)
      const said = own.trim() ? own : plainReply(saidReply(sqlite, messageId, own).last)
      const news = withoutSteps(sqlite, messageId, said)
      if (author.kind !== 'agent' || streaming || !said.trim()) return null
      const who = nameOf(sqlite, author.agentId)
      return {
        // What it wrote because the person asked for it: `person.tell` alone makes such a message, by its own rules (decision 231).
        ...{ id: `message:${messageId}`, kind: told ? 'told' : 'message' },
        about: { what: 'chat', id: roomId },
        title: told ? `${who} wrote to you` : `${who} wrote something`,
        // The name of a room goes with the words, never into the title. A direct chat is called as its agent.
        text: isRoom(sqlite, roomId)
          ? `${chatName(sqlite, roomId)}: ${news || STEPS_ONLY}`
          : news || STEPS_ONLY,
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
  const { answers, ...told } = one
  const shown = settings.hideDetails ? { text: null } : short(one.text)
  return AppNoticeSchema.parse({
    ...{ ...told, ...shown, quiet: isQuiet(settings, now), at: event.ts },
    // Nobody answers from a notification what they could read only a part of.
    ...(answers && shown.text !== null && !('cut' in shown) ? { answers } : {}),
  })
}
