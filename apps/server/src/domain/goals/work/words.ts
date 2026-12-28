import type { GoalLineView } from '@score/contract'
import type { ExchangeAction, GoalOrders } from '@score/contract'
import { z } from 'zod'
import { redact, redactBounded } from '../../../redact.ts'
import { quote } from '../../exchanges/agent-quote.ts'

// What Score tells an agent that works on a goal, and how it reads what the agent says of it (decision 241). What an agent says
// is data: it may tick a line that is on the card and say that nothing is left, no more.

const NOTE_MAX = 300
const SAID_MAX = 400
/** One line of words, without keys, not longer than this. */
export const short = (text: string, max = NOTE_MAX): string =>
  redactBounded(redact(text), max).replace(/\s+/g, ' ').trim()

const SaidSchema = z.object({
  nothing_left: z.boolean().default(false),
  words: z.string().default(''),
  seen: z
    .array(z.object({ line: z.string(), met: z.boolean(), note: z.string().default('') }))
    .max(50)
    .default([]),
})
export interface Said {
  nothingLeft: boolean
  words: string
  seen: { line: string; met: boolean; note: string }[]
}
const NOTHING: Said = { nothingLeft: false, words: '', seen: [] }
const BLOCK = /```score-goal[ \t]*\r?\n([\s\S]*?)\r?\n```/g

/** Exactly one whole block counts; anything else says nothing, so that no doubt ever ends a goal. */
export function readSaid(reply: string): Said {
  const found = [...reply.matchAll(BLOCK)]
  if (found.length !== 1 || reply.split('```score-goal').length !== 2) return NOTHING
  let value: unknown
  try {
    value = JSON.parse(found[0]![1]!)
  } catch {
    return NOTHING
  }
  const said = SaidSchema.safeParse(value)
  if (!said.success) return NOTHING
  const { nothing_left: nothingLeft, words, seen } = said.data
  return {
    ...{ nothingLeft, words: short(words, SAID_MAX) },
    seen: seen.map((one) => ({ ...one, note: short(one.note) })),
  }
}
/** The reply without what is only for Score. */
export const withoutBlocks = (reply: string): string =>
  reply.replace(/```score-(?:goal|action)[^\n]*\n[\s\S]*?(?:\n```|$)/g, '').trim()

/** What the giver hears of a part that came back. */
export function resultOf(reply: string, action: ExchangeAction | undefined): string {
  const said = withoutBlocks(reply)
  const more =
    action?.action === 'reply'
      ? action.text
      : action?.action === 'approve'
        ? `Approved: ${action.note}`
        : action?.action === 'send_back'
          ? `Not good yet: ${action.note}`
          : ''
  return [more, said].filter(Boolean).join('\n\n') || 'It ended without a word.'
}

const RULES = (copy: boolean) =>
  copy
    ? 'You work in the goal’s own copy of the project, on its own branch. Score commits everything after each round. Don’t push, don’t change the branch, and start nothing that goes on after your turn.'
    : 'You work in your own folder. Start nothing that goes on after your turn.'
const SAY_LINES = (lines: readonly GoalLineView[]) => {
  const seen = lines.filter(({ kind }) => kind === 'see')
  return [
    ...(seen.length
      ? [
          'These lines have to be true at the end. A tick counts only from an agent that changed nothing for this goal:',
          ...seen.map(({ id, words }) => `- [${id}] ${words}`),
        ]
      : []),
    ...lines.flatMap(({ kind, words }) =>
      kind === 'command' ? [`- Score runs “${words}” itself after each round.`] : [],
    ),
  ]
}
const HOW_TO_SAY = (example: string, starter: boolean) =>
  [
    `At the end of your last message put one block like this${starter ? '. "nothing_left": true only when nothing of the goal is left to do' : ''}. In "seen" stand only lines you have looked at yourself, by their id; leave it out otherwise:`,
    `\`\`\`score-goal\n{${starter ? '"nothing_left": false, ' : ''}"words": "In one sentence: what was done", "seen": [{"line": "${example}", "met": true, "note": "what you saw"}]}\n\`\`\``,
  ].join('\n')
const personWrote = (words: readonly string[]) =>
  words.length ? ['', 'The person wrote meanwhile:', ...words.map((text) => `> ${text.replaceAll('\n', '\n> ')}`)] : [] // prettier-ignore

export interface RoundAsk {
  round: number
  orders: GoalOrders
  lines: readonly GoalLineView[]
  others: readonly { agentId: string; name: string }[]
  /** The person's words that nobody has read yet. */
  words: readonly string[]
  copy: boolean
  /** The time is over; this one is for a change that came before. */
  last?: boolean
}

/** For the agent who starts, at the beginning of a round. */
export function roundInput(ask: RoundAsk): string {
  const { round, orders, lines, others, words, copy } = ask
  const { end } = orders
  const until =
    end.kind === 'rounds' ? ` of at most ${end.rounds}` : ask.last ? ', the last one: the time is over' : end.kind === 'time' ? `; it ends at ${end.at}` : '; it ends when the person stops it' // prettier-ignore
  const state = lines.filter((line) => line.state !== 'unchecked')
  const found = state.map(
    ({ words: line, state: is, note }) =>
      `- ${line}: ${is === 'met' ? 'met' : is === 'not_met' ? 'not met' : is === 'says' ? 'said by who did it' : 'not looked at since the last change'}${note ? ` (${note})` : ''}`,
  )
  return [
    `This is round ${round}${until}. The person’s goal:`,
    '',
    orders.text.trim(),
    '',
    ...SAY_LINES(lines),
    ...(found.length ? ['', 'As it stands now:', ...found] : []),
    '',
    RULES(copy),
    others.length
      ? `You may use sub-agents of your own. You may also give parts to ${others.map(({ agentId, name }) => `${name} (“${agentId}”)`).join(', ')} and nobody else, with a score-action block; what they find comes back to you. They work one after the other, never at the same time as you.`
      : 'You may use sub-agents of your own.',
    'Do as much of the goal as makes sense in one go. The next round begins with you again.',
    ...(orders.stopEarly ? [] : ['The person wants it to go on until the end above, also when it looks done: look for what could be better.']), // prettier-ignore
    ...personWrote(words),
    '',
    HOW_TO_SAY(lines.find(({ kind }) => kind === 'see')?.id ?? 'id', true),
  ].join('\n')
}

/** For an agent that got a part from another one. */
export function partInput(
  given: {
    from: string
    action: Extract<ExchangeAction, { action: 'ask' | 'review' | 'handoff' }>
  },
  { lines, words, copy, goal }: Pick<RoundAsk, 'lines' | 'words' | 'copy'> & { goal: string },
): string {
  const { from, action } = given
  const what =
    action.action === 'review'
      ? `${from} asks you to look at their work.`
      : action.action === 'ask'
        ? `${from} asks you something.`
        : `${from} gives you a part of the work.`
  const comments = 'comments' in action ? (action.comments ?? []) : []
  return [
    `${what} Your answer goes back to ${from}.`,
    '',
    quote(from, action.action === 'ask' ? action.question : action.note),
    ...comments.map(({ path, line, text }) => `> ${path}:${line} ${redact(text)}`),
    '',
    'The goal of the person that this belongs to:',
    '',
    goal.trim(),
    '',
    ...SAY_LINES(lines),
    '',
    RULES(copy),
    ...personWrote(words),
    '',
    HOW_TO_SAY(lines.find(({ kind }) => kind === 'see')?.id ?? 'id', false),
  ].join('\n')
}

/** What came back to the one who gave the parts. */
export const backInput = (
  results: readonly { name: string; state: string; result: string | null }[],
  words: readonly string[],
): string =>
  [
    ...results.map(({ name, state, result }) =>
      state === 'done'
        ? `${name} is done.\n\n${quote(name, result ?? '')}`
        : `${name} did not finish.${result ? `\n\n${quote(name, result)}` : ''}`,
    ),
    ...personWrote(words),
    '',
    'Go on with your part. End with the score-goal block as before, or give another part.',
  ].join('\n')

export const REFUSED = {
  not_listed: 'that agent isn’t on the goal’s list',
  own_work: 'you can’t give a part to yourself',
  too_deep: 'parts were passed on too often already',
  too_many: 'too many parts are open already',
} as const
export const refusedInput = (reasons: readonly string[]): string =>
  `Score didn’t pass that on: ${reasons.join('; ')}. Do it yourself, or end your part.`

export const goOnInput = (words: readonly string[], why?: string): string =>
  [
    why ?? 'You were stopped in the middle. Look at what is there, then go on with your part.',
    ...personWrote(words),
    '',
    'End with the score-goal block as before.',
  ].join('\n')
export const toldInput = (words: readonly string[]): string =>
  [
    ...personWrote(words).slice(1),
    '',
    'See to it in this round. End with the score-goal block as before.',
  ].join('\n')
