import type { AppChat, AppMessage, AppPart, Message, MessagePart, Room } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { nameOf } from '../../domain/plain-names.ts'
import type { ShownElsewhere } from './context.ts'

// What Score knows, as the app shows it (decision 232): shapes of their own, so that a change of Score's pages breaks no phone. Pure.

export const authorOf = ({ author }: Message) => (author.kind === 'agent' ? author.agentId : null)
/** The files of a message in a fixed order; `n` is a place in it. */
export const filesOf = (message: Message, { filesIn }: Pick<ShownElsewhere, 'filesIn'>) =>
  filesIn(message.parts, authorOf(message) ?? '')

/** One line for what only Score's pages can show. Null: it stands elsewhere in the message, or says nothing by itself. */
function otherwise(part: MessagePart): string | null {
  switch (part.kind) {
    case 'plan':
      return 'A plan. Open Score to see it.'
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

export function messageView(message: Message, shown: Pick<ShownElsewhere, 'filesIn'>): AppMessage {
  const parts: AppPart[] = []
  const steps = message.parts.filter(({ kind }) => kind === 'tool' || kind === 'thinking')
  const names = steps.flatMap((step) => (step.kind === 'tool' ? [step.tool] : []))
  for (const part of message.parts) {
    if (part.kind === 'text')
      parts.push({ kind: 'text', text: part.text, fromOthers: part.strangers === true })
    else if (part.kind === 'shared') parts.push({ kind: 'text', text: part.text, fromOthers: true })
    else if (part.kind === 'summary')
      parts.push({ kind: 'text', text: part.text, fromOthers: false }) // prettier-ignore
    else if (part.kind === 'approval') parts.push({ kind: 'approval', id: part.approvalId })
    else if (part === steps[0])
      parts.push({ kind: 'steps', count: steps.length, names: [...new Set(names)].slice(0, 20) })
    else {
      const text = otherwise(part)
      if (text !== null) parts.push({ kind: 'other', text })
    }
  }
  const { files, inScore } = filesOf(message, shown)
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

export const chatView = (sqlite: DatabaseSync, room: Room): AppChat => ({
  id: room.id,
  kind: room.kind === 'direct' ? 'agent' : room.role === 'team' ? 'team' : 'room',
  name: room.kind === 'direct' ? nameOf(sqlite, room.leadAgentId) : room.name,
  agentId: room.kind === 'direct' ? room.leadAgentId : null,
  ...{ members: room.members, unread: room.unread, working: room.activeAgents },
  archived: room.archived === true,
})
