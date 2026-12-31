import { createHash } from 'node:crypto'
import {
  approvalKind,
  approvalReasons,
  canApprove,
  listFacts,
  otherReasons,
  placeLine,
  programFacts,
  type Approval,
} from '@score/contract'
import { redact } from '../redact.ts'
import { TEXT_MAX, type Entity } from './api.ts'
import { isPlainCommand, namesRights } from './plain-command.ts'

// A Score agent's question as one message (RT.U5-2, 5): the same words as its card in Score. What can't be shown there exactly
// as it is here is not offered at all; then only a line says that something waits.

/** Telegram may drop or draw these otherwise than the card: what is read there would not be what is asked. */
const unseen = (text: string) =>
  /[\p{C}\p{DI}\u2028\u2029\u2800]/u.test(text.replace(/[\n\t]/g, ''))
/** The redactor took something out, or the card wrote out what has no look of its own (`\u{200b}`). */
const hasHidden = (text: string) => text.includes('[redacted]') || text.includes('\\u{')
/** As long as the server keeps them, and up to three bytes less: longer ones were cut. */
const TITLE_MAX = 120
const WORDS_MAX = 500
const ROW_MAX_BYTES = 2048 - 3
/** For the line that is written when it is sent. */
const WAITS_MAX = 80

/**
 * Calls that are no command. Any other title counts as one, so that a new kind is looked at strictly; and so is a tool of a
 * coding program, which may hold a command.
 */
const OTHER =
  /^(?:(?:Read|Write|Change) a file|Search the (?:files|web)|Open a web page|Use a tool of an outside server|Use one of Score's tools)$/
export const isCommand = ({ title, sandbox, list }: Approval) =>
  !OTHER.test(title) &&
  // A connector's tool, whatever its card calls it.
  list === undefined &&
  sandbox?.kind !== 'desk' &&
  sandbox?.kind !== 'shared-desk'

/** What Telegram would make a link of: addresses, @names, /words, #words, numbers of telephones. */
const LINKISH = /[/@#$]|\S[.:]\S|\d[\d\s()-]{5,}\d/

export interface Asked {
  text: string
  entities: Entity[]
  /** Of everything that is shown. */
  digest: string
}

/**
 * What stands under the command, when this may be answered from a phone, by Telegram or by Score's app: once or not at all, and only
 * when all of it can be shown and says what will happen. Null: it can only be answered in Score.
 */
export function answeredOnPhone(approval: Approval): string[] | null {
  const { command, program, choices, title } = approval
  if (approval.origin !== 'score-agent' || !canApprove(approval)) return null
  if (!choices.includes('once') || !choices.includes('deny')) return null
  // Several calls are ticked one by one, and a server's question has choices of its own (RT.R3-31). Names, such as a subject and
  // a sender, are words of others that this message doesn't show; without them a press may not answer (decision 228).
  if (approval.list) {
    const { asks, calls } = approval.list
    if (asks === 'server' || calls.length > 1 || calls[0]!.names.length > 0) return null
  }
  if (program?.hides || title.length >= TITLE_MAX) return null
  if ((program?.words?.length ?? 0) >= WORDS_MAX) return null
  // The text of a coding program is kept whole elsewhere.
  const kept = [approval.description, ...(program ? [] : [command])]
  if (kept.some((words) => Buffer.byteLength(words) >= ROW_MAX_BYTES)) return null
  if (isCommand(approval) ? !isPlainCommand(command) : namesRights(command)) return null
  const reasons = approvalReasons(approval)
  return [
    ...programFacts(approval),
    ...(reasons.length > 1 ? reasons.map((reason) => `• ${reason}`) : reasons),
    placeLine(approval)!,
  ]
}
/**
 * The same for a connector's card in Score's app, which draws every call with its names and says in its yes which ones it showed
 * (decision 228): what stands under them. Null: something was cut on the way here, or nobody knows where it goes.
 */
export function callsOnPhone(approval: Approval): string[] | null {
  const { list, choices, title, description } = approval
  if (!list || approval.origin !== 'score-agent' || !canApprove(approval)) return null
  if (!choices.includes('once') || !choices.includes('deny') || title.length >= TITLE_MAX)
    return null
  if (Buffer.byteLength(description) >= ROW_MAX_BYTES) return null
  if (list.calls.some(({ shown }) => namesRights(shown))) return null
  const reasons = otherReasons(approvalReasons(approval))
  return [
    ...(reasons.length > 1 ? reasons.map((reason) => `• ${reason}`) : reasons),
    listFacts(list, null),
  ]
}
/** Every sign has a look of its own, and nothing was taken out. */
export const showsAll = (text: string) => !unseen(text) && !hasHidden(text) && redact(text) === text

/** Null: it can only be answered in Score. `chat`: where the agent asks. */
export function approvalMessage(
  approval: Approval,
  agentName: string,
  chat: string | null,
): Asked | null {
  const { command } = approval
  const below = answeredOnPhone(approval)
  if (!below) return null
  const entities: Entity[] = []
  let text = ''
  /** What others may have worded is set off as code is: Telegram makes no link of it. */
  const line = (words: string, end: string) => {
    if (LINKISH.test(words))
      entities.push({ type: 'code', offset: text.length, length: words.length })
    text += words + end
  }
  line(`${agentName} needs you${chat === null ? '' : ` in ${chat}`} · ${approvalKind(approval)}`, '\n\n') // prettier-ignore
  entities.push({ type: 'pre', offset: text.length, length: command.length })
  text += `${command}\n\n`
  below.forEach((words, at) => line(words, at === below.length - 1 ? '' : '\n'))
  if (text.length > TEXT_MAX - WAITS_MAX || !showsAll(text)) return null
  return {
    ...{ text, entities },
    digest: createHash('sha256')
      .update(JSON.stringify([approval.id, text, approval.expiresAt]))
      .digest('hex'),
  }
}

/** For how long from now, which needs no time zone: the person may be anywhere. */
export function waitsFor(until: string, now: number): string {
  const minutes = Math.floor((Date.parse(until) - now) / 60_000)
  if (minutes < 1) return 'It waits for less than a minute.'
  const hours = Math.floor(minutes / 60)
  const count = (n: number, one: string) => (n === 0 ? [] : [`${n} ${one}${n === 1 ? '' : 's'}`])
  return `It waits for another ${[...count(hours, 'hour'), ...count(minutes % 60, 'minute')].join(' and ')}.`
}

/** It was asked, and then the person set its rule to Never. */
export const RULE_IS_NEVER = 'Your rule for this is “Never” now, so it wasn’t done.'
const CLOSED = 'This was closed before it was answered, so nothing was run.'

/** How a question ended, in the words of the card. Null: it still waits. */
export function decidedText(approval: Approval): string | null {
  if (approval.closedReason === 'rule_never') return RULE_IS_NEVER
  if (approval.decision) {
    const { choice, by } = approval.decision
    if (by === 'timeout') return 'Nobody answered in time, so nothing was run.'
    if (by !== 'you') return 'This was answered somewhere else.'
    return choice === 'deny' ? 'You didn’t allow this.' : 'You allowed this.'
  }
  if (approval.status === 'expired') return 'Nobody answered in time, so nothing was run.'
  return approval.status === 'pending' ? null : CLOSED
}
