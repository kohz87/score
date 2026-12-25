import type { AppApproval, Approval } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { chatName, nameOf } from '../../domain/plain-names.ts'
import { cardDigest } from '../proofs.ts'
import type { ShownElsewhere } from './context.ts'
import { shownChat } from './shown-chats.ts'

// An approval as a card of the app (decision 232). The phone shows all of it and signs exactly that; what it can't show whole, or
// what this file doesn't know, is answered in Score.

/** Every field of an approval that this card shows, or that says nothing about what is allowed. */
const KNOWN: Record<keyof Approval, true> = {
  ...{ id: true, origin: true, phase: true, status: true, actionable: true, linkedTo: true },
  ...{ agentId: true, subagentId: true, title: true, command: true, cwd: true, description: true },
  ...{ choices: true, sandbox: true, grant: true, closedReason: true, program: true },
  ...{ createdAt: true, expiresAt: true, decision: true, delivery: true, blocking: true },
  refs: true,
}
/** As long as a message of Telegram: more than that nobody reads on a phone. */
const COMMAND_MAX = 4000

const HERE = 'This one is answered in Score, on a computer.'
const NO_KEY = 'This phone has no fingerprint reader, so it can only refuse.'

export function approvalCard(
  sqlite: DatabaseSync,
  approval: Approval,
  /** Whether the phone that asks has its second key. */
  approves: boolean,
  { answeredOnPhone, showsAll }: Pick<ShownElsewhere, 'answeredOnPhone' | 'showsAll'>,
): AppApproval {
  const room = approval.refs.find((ref) => ref.kind === 'room')?.roomId ?? null
  const below = answeredOnPhone(approval)
  const card = {
    ...{
      id: approval.id,
      at: approval.createdAt,
      until: approval.expiresAt,
      chatId: shownChat(sqlite, room),
    },
    ...{ agentId: approval.agentId, agentName: nameOf(sqlite, approval.agentId) },
    ...{ title: approval.title, command: approval.command.slice(0, COMMAND_MAX) },
    lines: [...(room ? [`Asked in ${chatName(sqlite, room)}`] : []), ...(below ?? [])],
  }
  const whole =
    below !== null &&
    approval.actionable &&
    card.command === approval.command &&
    Object.keys(approval).every((field) => field in KNOWN) &&
    showsAll([card.agentName, card.title, card.command, ...card.lines].join('\n'))
  return {
    ...{ kind: 'approval', ...card, digest: cardDigest(card) },
    onlyInScore: whole ? (approves ? null : NO_KEY) : HERE,
  }
}
