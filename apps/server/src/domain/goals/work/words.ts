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
  ask: z.string().default(''),
  word: z.string().default(''),
  seen: z
    .array(z.object({ line: z.string(), met: z.boolean(), note: z.string().default('') }))
    .max(50)
    .default([]),
})
export interface Said {
  nothingLeft: boolean
  words: string
  /** A question that the person has to answer first; empty: none. */
  ask: string
  seen: { line: string; met: boolean; note: string }[]
}
const NOTHING: Said = { nothingLeft: false, words: '', ask: '', seen: [] }
const LAST = /(?:^|\n)```score-goal[ \t]*\r?\n((?:(?!```)[\s\S])*?)\r?\n```$/
const ACTION_LAST = /(?:^|\n)```score-action[ \t]*\r?\n(?:(?!\n```)[\s\S])*\n```$/

/** Where the block that counts stands in the reply. Null: none does. */
export function saidAt(reply: string, word: string) {
  // Both only take away from the end, so the place is the one in the reply.
  const found = LAST.exec(reply.trimEnd().replace(ACTION_LAST, '').trimEnd())
  if (!found || word === '') return null
  let value: unknown
  try {
    value = JSON.parse(found[1]!)
  } catch {
    return null
  }
  const said = SaidSchema.safeParse(value)
  if (!said.success || said.data.word !== word) return null
  return { said: said.data, start: found.index, end: found.index + found[0].length }
}

/**
 * Only a whole block at the very end counts, with the word that this round has; a block for handing on may follow it. Whatever
 * else looks like one, such as a text quoted from a file, says nothing, so that no doubt ever ends a goal.
 */
export function readSaid(reply: string, word: string): Said {
  const said = saidAt(reply, word)?.said
  if (!said) return NOTHING
  const { nothing_left: nothingLeft, words, ask, seen } = said
  return {
    ...{ nothingLeft, words: short(words, SAID_MAX), ask: short(ask, SAID_MAX) },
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
    ? 'You work in the goal’s own copy of the project, on its own branch. Score commits everything after each round. Don’t push, don’t change the branch, and start nothing that goes on after your turn. Score never installs packages: when they are missing, or you change the lock file, run the project’s install command yourself. The person is asked about it like about any other command.'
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
const HOW_TO_SAY = (example: string, starter: boolean, word: string) =>
  [
    `End your last message with one block like this, with nothing after it${starter ? '. "nothing_left": true only when nothing of the goal is left to do' : ''}. In "seen" stand only lines you have looked at yourself, by their id; leave it out otherwise. A question that the person has to answer before you can go on goes in as "ask": "…"; the goal waits for them then. They see nothing else of what you wrote, so the question says itself, in a few sentences, all that they need to answer it. "word" stays as it is:`,
    `\`\`\`score-goal\n{"word": "${word}", ${starter ? '"nothing_left": false, ' : ''}"words": "In one sentence: what was done", "seen": [{"line": "${example}", "met": true, "note": "what you saw"}]}\n\`\`\``,
  ].join('\n')
/** The card at the end shows the starter's last message and nothing else of what was written (decision 256). */
const ANSWER =
  'Your last message is the answer that the person reads. They see nothing else of what you or the others wrote. So what they asked for stands in it itself, whole: the text, the list, the finding, the verdict with its reasons, not a report that it is done. That holds also when it was finished in an earlier message or round. Of changed files, say in a few words what is different.'
const personWrote = (words: readonly string[]) =>
  words.length ? ['', 'The person wrote meanwhile:', ...words.map((text) => `> ${text.replaceAll('\n', '\n> ')}`)] : [] // prettier-ignore

/** What the card says under "Ask me first about". */
const ASK_FIRST = ({ look, packages }: GoalOrders['askFirst']): string[] => {
  const what = [
    look ? 'change how something looks' : '',
    packages ? 'add or change a package that the project uses' : '',
  ].filter(Boolean)
  return what.length
    ? [
        `The person wants to be asked before you ${what.join(', or ')}. Don’t do it before they said yes: end your turn with the question as "ask" in the block below. That holds for your sub-agents too.`,
      ]
    : []
}

export interface RoundAsk {
  round: number
  orders: GoalOrders
  lines: readonly GoalLineView[]
  others: readonly { agentId: string; name: string }[]
  /** The person's words that nobody has read yet. */
  words: readonly string[]
  copy: boolean
  /** What an agent has to say in its block. */
  word: string
  /** Worktrees whose work isn't on the goal's branch. */
  leftBehind?: readonly string[]
  /** How ready the copy is: its packages, and what prepares it. */
  ready?: readonly string[]
  /** What the round before left open. */
  open?: readonly string[]
  /** Whoever had the goal first has left in the middle of the round. */
  after?: string | null
  /** The time is over; this one is for a change that came before. */
  last?: boolean
}

/** For the agent who starts, at the beginning of a round. */
export function roundInput(ask: RoundAsk): string {
  const {
    round,
    orders,
    lines,
    others,
    words,
    copy,
    word,
    leftBehind = [],
    ready = [],
    open = [],
    after = null,
  } = ask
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
    ...ready,
    others.length
      ? `You may use sub-agents of your own. You may also give parts to ${others.map(({ agentId, name }) => `${name} (“${agentId}”)`).join(', ')} and nobody else, with a score-action block; what they find comes back to you. They work one after the other, never at the same time as you.`
      : 'You may use sub-agents of your own.',
    ...ASK_FIRST(orders.askFirst),
    ...(leftBehind.length
      ? [
          `A sub-agent’s work is still in ${leftBehind.join(', ')} and not on the goal’s branch. Score never commits those folders. Take over what is good, then remove them.`,
        ]
      : []),
    'Do as much of the goal as makes sense in one go. The next round begins with you again.',
    ANSWER,
    ...(after === null ? [] : ['', `${after}, so you take over in the middle of this round. Look at what is there and go on from it.`]), // prettier-ignore
    ...(open.length ? ['', after === null ? 'Still open from the last round. See to it first:' : 'What there is so far:', ...open.flatMap((text) => ['', text]), ''] : []), // prettier-ignore
    ...(orders.stopEarly ? [] : ['The person wants it to go on until the end above, also when it looks done: look for what could be better.']), // prettier-ignore
    ...personWrote(words),
    '',
    HOW_TO_SAY(lines.find(({ kind }) => kind === 'see')?.id ?? 'id', true, word),
  ].join('\n')
}

/** For an agent that got a part from another one. */
export function partInput(
  given: {
    from: string
    action: Extract<ExchangeAction, { action: 'ask' | 'review' | 'handoff' }>
  },
  {
    lines,
    words,
    copy,
    goal,
    word,
    askFirst,
  }: Pick<RoundAsk, 'lines' | 'words' | 'copy' | 'word'> & {
    goal: string
    askFirst: GoalOrders['askFirst']
  },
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
    ...ASK_FIRST(askFirst),
    ...personWrote(words),
    '',
    HOW_TO_SAY(lines.find(({ kind }) => kind === 'see')?.id ?? 'id', false, word),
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
    'Go on with your part. When it is done, your last message has what was asked for itself, whole, and what came back of it that matters: it is read without anything written before. End with the score-goal block as before, or give another part.',
  ].join('\n')

export const REFUSED = {
  not_listed: 'that agent isn’t on the goal’s list',
  own_work: 'you can’t give a part to yourself',
  too_deep: 'parts were passed on too often already',
  too_many: 'too many parts are open already',
  last_turns: 'this is the last round, and its last turns are for finishing',
} as const
export const refusedInput = (reasons: readonly string[]): string =>
  `Score didn’t pass that on: ${reasons.join('; ')}. Do it yourself, or end your part.`

const TASK = '\n\nWhat you were asked:\n\n'
/** `task`: what the turn that broke off was asked. Its program may never have read it, so it stands there again. */
export const goOnInput = (words: readonly string[], why?: string, task?: string): string =>
  [
    why ?? 'You were stopped in the middle. Look at what is there, then go on with your part.',
    ...personWrote(words),
    '',
    'End with the score-goal block as before.',
  ].join('\n') + (task === undefined ? '' : TASK + task.split(TASK).at(-1)!)
export const LOST_NOW =
  'Your last turn ended, but Score couldn’t use its answer. What you did in the files is still there. Look at it, do nothing twice, then go on with your part and say again what you found.'
/** What the input of a step begins with when the one before it couldn’t look; it stays as it is, for goals that are at work. */
export const LOOK_AGAIN = 'This computer had too little memory'
export const LOOK_NOW = `${LOOK_AGAIN} or disk space for the app. There is enough now. Open the app, look at what you couldn’t look at before, then go on with your part.`
/** The copy can't be committed as it is. */
export const troubleInput = (words: readonly string[], trouble: string): string =>
  goOnInput(
    words,
    `Score can’t commit the work of this goal: ${trouble} Put that right first, without losing work, then go on with your part.`,
  )
/** After a question to the person. */
export const askedInput = (question: string): string =>
  goOnInput(
    [],
    `You asked the person: “${question}” Their answer stands below. If there is none, do it without what you asked for.`,
  )
/** For an agent whose program doesn't look for them itself. */
export const readFirst = (files: readonly string[]): string =>
  `The person’s instructions for this project also lie above the goal’s copy. Your program doesn’t show them to you. Read ${files.length === 1 ? 'this file' : 'these files, in this order,'} before you do anything else, and hold to ${files.length === 1 ? 'it' : 'them'}, your sub-agents too:\n${files.map((file) => `- ${file}`).join('\n')}`
/** As its turn begins: with what the person wrote since the step was made, and the word of the round, which the agent may have lost. */
export const withWords = (input: string, words: readonly string[], word: string): string =>
  [
    input,
    ...personWrote(words),
    ...(word === '' || input.includes(`"word": "${word}"`)
      ? []
      : ['', `The score-goal block has the word “${word}” as "word".`]),
  ].join('\n')
export const toldInput = (words: readonly string[]): string =>
  [
    ...personWrote(words).slice(1),
    '',
    'See to it in this round. End with the score-goal block as before.',
  ].join('\n')
