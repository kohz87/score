import type { Message } from '@score/contract'
import { handOffWords, type NameOf } from '../../routes/chat/hand-off-words.ts'
import { mayRun, stepVerb } from '../../routes/chat/step-model.ts'

export type ActivityRow = {
  key: string
  agentId: string | null
  verb: string
  target: string
  status: 'running' | 'ok' | 'error'
}

/** How many steps the messages hold, without building their rows. */
export function stepCount(messages: readonly Message[]): number {
  let count = 0
  for (const message of messages)
    for (const part of message.parts) if (part.kind === 'tool') count += 1
  return count
}

/**
 * Every tool call of the messages, in message then part order. A call still marked running in a message that is no
 * longer streaming has finished, so it reads ok, unless its turn goes on further down.
 */
export function activityRows(messages: readonly Message[], nameOf: NameOf): ActivityRow[] {
  const rows: ActivityRow[] = []
  for (const message of messages) {
    const agentId = message.author.kind === 'agent' ? message.author.agentId : null
    message.parts.forEach((part, index) => {
      if (part.kind !== 'tool') return
      const handed = handOffWords(part, nameOf)
      const status = part.status === 'running' && !mayRun(message) ? 'ok' : part.status
      // The part index is a number after the last colon, so the key is unique whenever message ids are.
      rows.push({
        key: `${message.id}:${index}`,
        agentId,
        verb: handed?.verb ?? stepVerb(part.tool),
        target: handed?.target ?? part.args,
        status,
      })
    })
  }
  return rows
}
