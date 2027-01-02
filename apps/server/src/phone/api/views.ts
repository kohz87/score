import {
  TO_TELEGRAM,
  type AppChat,
  type AppMessage,
  type AppPart,
  type Message,
  type MessagePart,
  type Room,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { plainReply } from '../../domain/exchanges/plain-reply.ts'
import { nameOf } from '../../domain/plain-names.ts'
import { messageFromRow } from '../../domain/rooms.ts'
import { withoutSteps } from '../../domain/work-status/answer-text.ts'
import { hasFailure } from '../../domain/work-status/failures.ts'
import type { ShownElsewhere } from './context.ts'
import { drawnField, namedIn } from './drawn-named.ts'

// What Score knows, as the app shows it (decision 232): shapes of their own, so that a change of Score's pages breaks no phone. Pure.

export const authorOf = ({ author }: Message) => (author.kind === 'agent' ? author.agentId : null)
/** The files of a message in a fixed order; `n` is a place in it. */
export const filesOf = (message: Message, { filesIn }: Pick<ShownElsewhere, 'filesIn'>) =>
  filesIn(message.parts, authorOf(message) ?? '', message.id)

/** One line for what only Score's pages can show. Null: it stands elsewhere in the message, or says nothing by itself. */
function otherwise(part: MessagePart): string | null {
  switch (part.kind) {
    case 'plan':
      return 'A plan. Open Score to see it.'
    case 'goal':
      return 'Long work. Open Score to see it.'
    case 'goal_note':
      return part.round === null
        ? 'The goal has ended.'
        : `Round ${part.round} of the goal is over.`
    case 'code':
      return 'Something from Code. Open Score to see it.'
    case 'ref':
      return `About: ${part.title}`
    case 'notice':
      return part.text
    case 'review':
      return part.verdict === 'approved' ? 'Approved the work.' : 'Asked for changes.'
    default:
      return null
  }
}

/** `beside`: with the result of a task, how many files of its work aren't in this message (`filesBeside`). */
export function messageView(
  message: Message,
  shown: Pick<ShownElsewhere, 'filesIn'> & {
    /** The answer on the end card of a goal. */
    answerOf?: (this: void, goalId: string) => string | null
  },
  beside = 0,
): AppMessage {
  const parts: AppPart[] = []
  const steps = message.parts.filter(({ kind }) => kind === 'tool' || kind === 'thinking')
  const names = steps.flatMap((step) => (step.kind === 'tool' ? [step.tool] : []))
  const plain = (text: string) =>
    message.author.kind === 'agent' ? plainReply(text, message.streaming) : text
  const named = namedIn(message)
  for (const part of message.parts) {
    if (part.kind === 'text')
      parts.push({
        ...{ kind: 'text', text: plain(part.text), fromOthers: part.strangers === true },
        ...drawnField(named.get(part)),
      })
    else if (part.kind === 'shared') parts.push({ kind: 'text', text: part.text, fromOthers: true })
    else if (part.kind === 'summary')
      parts.push({ kind: 'text', text: part.text, fromOthers: false }) // prettier-ignore
    else if (part.kind === 'approval') parts.push({ kind: 'approval', id: part.approvalId })
    else if (part === steps[0])
      parts.push({ kind: 'steps', count: steps.length, names: [...new Set(names)].slice(0, 20) })
    else {
      const text = otherwise(part)
      const add = part.kind === 'notice' && part.add
      if (text !== null)
        parts.push({
          ...{ kind: 'other', text },
          ...(add ? { add: { agentId: add.agentId, state: add.state } } : {}),
        })
      const answer =
        part.kind === 'goal_note' && part.round === null ? shown.answerOf?.(part.goalId) : null
      if (answer) parts.push({ kind: 'text', text: answer, fromOthers: false })
    }
  }
  if (message.goesOn) parts.push({ kind: 'other', text: 'Goes on below.' })
  const told = message.parts.find((part) => part.kind === 'text' && part.toTelegram)
  if (told?.kind === 'text')
    parts.push({ kind: 'other', text: `${TO_TELEGRAM[told.toTelegram!]}.` })
  const { files, inScore: ofMessage } = filesOf(message, shown)
  const inScore = Math.max(ofMessage, beside)
  for (const [n, { name, from }] of files.entries()) {
    const own = message.parts.find((part) => 'mediaId' in from && 'mediaId' in part && part.mediaId === from.mediaId) // prettier-ignore
    parts.push({
      ...{ kind: 'file', n, name, image: own?.kind === 'image' },
      size: own?.kind === 'document' ? own.size : null,
    })
  }
  if (inScore > 0)
    parts.push({ kind: 'other', text: `${inScore} ${inScore === 1 ? 'file is' : 'files are'} only in Score.` }) // prettier-ignore
  return {
    ...{ id: message.id, chatId: message.roomId, topicId: message.jobId ?? null },
    ...{ agentId: authorOf(message), at: message.createdAt, writing: message.streaming, parts },
  }
}

const LAST_MAX = 160
const NEWEST = 5
const NO_FILES = { filesIn: () => ({ files: [], inScore: 0 }) }
/** The newest words, or the name of the newest file. Nothing that `GET …/messages` doesn't say too, and whose words they are. */
function lastOf(sqlite: DatabaseSync, chatId: string): AppChat['last'] {
  // Each job looked up by itself: a list of all of them, made anew for every chat, took two seconds with 2,000 rooms.
  const rows = sqlite
    .prepare(
      `SELECT * FROM messages WHERE room_id = ? AND deleted_at IS NULL
       AND (job_id IS NULL OR EXISTS (SELECT 1 FROM jobs WHERE jobs.id = messages.job_id AND jobs.deleted_at IS NULL))
       ORDER BY created_at DESC, id DESC LIMIT ${NEWEST}`,
    )
    .all(chatId)
  for (const row of rows) {
    const message = messageFromRow(row)
    const words = messageView(message, NO_FILES).parts.filter((part) => part.kind === 'text')
    const said = words.map((part) => withoutSteps(sqlite, message.id, part.text) || part.text).join(' ') // prettier-ignore
    const file = message.parts.find((part) => part.kind === 'document' || part.kind === 'image')
    const line = said.replace(/\s+/g, ' ').trim() || (file?.kind === 'document' ? file.name : file ? 'A picture' : '') // prettier-ignore
    if (!line) continue
    const text = line.length <= LAST_MAX ? line : `${line.slice(0, LAST_MAX - 1).replace(/[\uD800-\uDBFF]$/, '')}…` // prettier-ignore
    return { at: message.createdAt, agentId: authorOf(message), text, fromOthers: words.some((part) => part.fromOthers) } // prettier-ignore
  }
  return null
}

export const chatView = (sqlite: DatabaseSync, room: Room): AppChat => ({
  id: room.id,
  kind: room.kind === 'direct' ? 'agent' : room.role === 'team' ? 'team' : 'room',
  name: room.kind === 'direct' ? nameOf(sqlite, room.leadAgentId) : room.name,
  agentId: room.kind === 'direct' ? room.leadAgentId : null,
  // The app says that a chat was opened only while something in it is unread, and a failure nobody saw is (decision 260).
  unread: room.unread || (hasFailure(sqlite, room.id) ? 1 : 0),
  ...{ members: room.members, working: room.activeAgents },
  archived: room.archived === true,
  last: lastOf(sqlite, room.id),
})
