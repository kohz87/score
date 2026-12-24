import { createHash } from 'node:crypto'
import {
  approvalKind,
  approvalReasons,
  canApprove,
  placeLine,
  programFacts,
  type Approval,
} from '@score/contract'
import { redact } from '../redact.ts'
import { TEXT_MAX, type Entity } from './api.ts'

// A Score agent's question as one message (RT.U5-2, 5): the same words as its card in Score. What can't be shown there exactly
// as it is here is not offered at all; then only a line says that something waits.

const ROOT = /(?:^|[^\w-])(?:sudo|su|doas|pkexec|run0)(?![\w-])/
/** Telegram may drop or draw these otherwise than the card: what is read there would not be what is asked. */
const unseen = (text: string) => /[\p{C}\u2028\u2029]/u.test(text.replace(/[\n\t]/g, ''))

/** The server doesn't know what time it is for the person, who may be anywhere. */
const clockOf = (iso: string) => `${iso.slice(11, 16)} UTC`

export interface Asked {
  text: string
  entities: Entity[]
  /** Of everything that is shown. */
  digest: string
}

/** Null: it can only be answered in Score. */
export function approvalMessage(approval: Approval, agentName: string): Asked | null {
  const { command, program, choices } = approval
  if (approval.origin !== 'score-agent' || !canApprove(approval)) return null
  if (!choices.includes('once') || !choices.includes('deny')) return null
  if (program?.hides || ROOT.test(command)) return null
  const head = `${agentName} needs you · ${approvalKind(approval)}\n\n`
  const reasons = approvalReasons(approval)
  const below = [
    ...programFacts(approval),
    ...(reasons.length > 1 ? reasons.map((reason) => `• ${reason}`) : reasons),
    placeLine(approval)!,
    ...(approval.expiresAt === null ? [] : [`Waits until ${clockOf(approval.expiresAt)}`]),
  ]
  const text = `${head}${command}\n\n${below.join('\n')}`
  if (text.length > TEXT_MAX || unseen(text) || redact(text) !== text) return null
  return {
    text,
    entities: [{ type: 'pre', offset: head.length, length: command.length }],
    digest: createHash('sha256')
      .update(JSON.stringify([approval.id, text]))
      .digest('hex'),
  }
}

/** How a question ended, in the words of the card. Null: it still waits. */
export function decidedText(approval: Approval): string | null {
  if (approval.decision) {
    const { choice, by } = approval.decision
    if (by === 'timeout') return 'Nobody answered in time, so nothing was run.'
    if (by !== 'you') return 'This was answered somewhere else.'
    return choice === 'deny' ? 'You didn’t allow this.' : 'You allowed this.'
  }
  if (approval.status === 'expired') return 'Nobody answered in time, so nothing was run.'
  return approval.status === 'pending'
    ? null
    : 'This was closed before it was answered, so nothing was run.'
}
