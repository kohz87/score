import {
  AppJobWordsSchema,
  jobGrant,
  onlyChoice,
  oneTimeYes,
  type AppApproval,
  type AppCalls,
  type Approval,
  type ApprovalList,
  type ListedCall,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { chatName, nameOf } from '../../domain/plain-names.ts'
import { cardDigest } from '../proofs.ts'
import { isAlike } from './alike.ts'
import type { ShownElsewhere } from './context.ts'
import { shownChat } from './shown-chats.ts'

// An approval as a card of the app (decision 232). The phone shows all of it and signs exactly that; what it can't show whole, or
// what this file doesn't know, is answered in Score.

/** Every field of an approval that this card shows, or that says nothing about what is allowed. */
const KNOWN: Record<keyof Approval, true> = {
  ...{ id: true, origin: true, phase: true, status: true, actionable: true, linkedTo: true },
  ...{ agentId: true, subagentId: true, title: true, command: true, cwd: true, description: true },
  ...{ choices: true, sandbox: true, grant: true, closedReason: true, program: true, list: true },
  ...{ createdAt: true, expiresAt: true, decision: true, delivery: true, blocking: true },
  // `forAgent`: an offer for a computer. No yes of a phone counts for good.
  ...{ refs: true, forAgent: true },
}
/** The same of a list and of its calls. `next` is never offered here, and `serverAsksToo` only speaks of that. */
const KNOWN_LIST: Record<keyof ApprovalList, true> = {
  ...{ asks: true, server: true, tool: true, calls: true, fields: true, next: true },
  ...{ serverAsksToo: true, remember: true },
}
const KNOWN_CALL: Record<keyof ListedCall, true> = {
  ...{ n: true, names: true, args: true, shown: true, said: true, listed: true, ticked: true },
  ...{ state: true, note: true },
}
const knows = (known: object, one: object) => Object.keys(one).every((field) => field in known)
/** As long as a message of Telegram: more than that nobody reads on a phone. */
const COMMAND_MAX = 4000
/** Of all calls together. A mail that is to be moved takes about 200. */
const LIST_MAX = 16_000

const HERE = 'This one is answered in Score, on a computer.'
const ON_THE_WEB = 'Answer it in Score on the web.'
const NO_KEY = 'This phone has no fingerprint reader, so it can only refuse.'

/** What the server is told when the person says yes for this once, in its own words; null: it asks for more than that one choice. */
function plainYes({ asks, fields }: ApprovalList): AppCalls['yes'] {
  const choice = asks === 'server' ? onlyChoice(fields) : null
  const value = choice && oneTimeYes(fields)?.[choice.key]
  const option = choice?.options.find((one) => one.value === value)
  if (!choice || !option) return null
  return {
    ...{ question: choice.label, answer: option.label },
    sends: `${choice.key}: ${option.value}`,
  }
}
const listOf = (list: ApprovalList): AppCalls => ({
  ...{ asks: list.asks, server: list.server, tool: list.tool, yes: plainYes(list) },
  // Those of "the next ones" stood on no card.
  calls: list.calls
    .filter(({ listed }) => listed)
    .map(({ n, state, names, args, shown, said }) => ({
      ...{ n, open: state === 'waiting', names, args, shown, said },
    })),
})
/** Every word of it, as one text. */
const wordsOf = ({ server, tool, calls, yes }: AppCalls): string =>
  [
    ...[server, tool, ...(yes ? [yes.question, yes.answer, yes.sends] : [])],
    ...calls.flatMap(({ names, args, shown, said }) => [
      ...names.flatMap(({ what, who, when }) => [what, who ?? '', when ?? '']),
      ...args.flatMap(({ name, value }) => [name, value]),
      ...[shown, said ?? ''],
    ]),
  ].join('\n')

/** What the server asks that no phone may answer: where a tick for good is offered, or more than a yes for once is asked. */
const onTheWeb = ({ asks, remember }: ApprovalList, { yes }: AppCalls) =>
  asks === 'server' && (remember !== null || yes === null)
const CUT = /\n\[The rest was too long to show\.\]$/
/** Each question that is answered stands there, whole: a phone answers only what was read on it (decision 228). */
const asksWhole = ({ asks, calls }: AppCalls) =>
  asks === 'score' || calls.every(({ open, said }) => !open || (said !== null && !CUT.test(said)))

/** What the wider yes covers, where the computer offers it too and every word of it can be shown; a list has none here. */
function forJob(approval: Approval, showsAll: ShownElsewhere['showsAll']): string | null {
  const words = approval.list ? null : jobGrant(approval)
  const fits = words !== null && AppJobWordsSchema.safeParse(words).success
  return fits && showsAll(words) && !isAlike(words) ? words : null
}

export function approvalCard(
  sqlite: DatabaseSync,
  approval: Approval,
  /** Whether the phone that asks has its second key. */
  approves: boolean,
  shown: Pick<ShownElsewhere, 'commandOnPhone' | 'callsOnPhone' | 'showsAll'>,
): AppApproval {
  const room = approval.refs.find((ref) => ref.kind === 'room')?.roomId ?? null
  const given = approval.list
  const list = given && listOf(given)
  const below = list ? shown.callsOnPhone(approval) : shown.commandOnPhone(approval)
  const card = {
    ...{
      id: approval.id,
      at: approval.createdAt,
      until: approval.expiresAt,
      chatId: shownChat(sqlite, room),
    },
    ...{ agentId: approval.agentId, agentName: nameOf(sqlite, approval.agentId) },
    ...{ title: approval.title, command: list ? '' : approval.command.slice(0, COMMAND_MAX) },
    lines: [...(room ? [`Asked in ${chatName(sqlite, room)}`] : []), ...(below ?? [])],
    ...(list ? { list } : {}),
  }
  const words = list ? wordsOf(list) : card.command
  const whole =
    below !== null &&
    approval.actionable &&
    (list ? words.length <= LIST_MAX && asksWhole(list) : words === approval.command) &&
    knows(KNOWN, approval) &&
    (!given ||
      (knows(KNOWN_LIST, given) && given.calls.every((call) => knows(KNOWN_CALL, call)))) &&
    shown.showsAll([card.agentName, card.title, words, ...card.lines].join('\n'))
  const onlyThere = given && list && onTheWeb(given, list) ? ON_THE_WEB : HERE
  const mayBe = whole && onlyThere === HERE
  const wider = mayBe && approves ? forJob(approval, shown.showsAll) : null
  return {
    ...{ kind: 'approval', ...card, digest: cardDigest(card) },
    onlyInScore: mayBe ? (approves ? null : NO_KEY) : onlyThere,
    ...(wider === null ? {} : { forJob: wider }),
  }
}
