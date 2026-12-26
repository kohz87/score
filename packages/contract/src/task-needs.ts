import { z } from 'zod'
import type { TaskSummary } from './types.ts'

// How a task ends, and what it needs from the person (RT.U5-6, decision 230). One place for the words and the buttons, so the
// board, the bell, Home, the phone and the server can't differ.

/** What the agent says of its own work. Never guessed: without a word on it there is none. */
export const TaskOutcomeSchema = z.enum(['done', 'partly', 'couldnt'])
export type TaskOutcome = z.infer<typeof TaskOutcomeSchema>

export const TASK_NEEDS = [
  'start', // it was made by an agent and waits for the person's Start
  'question',
  'partly',
  'couldnt',
  'failed',
  'unclear', // its work ended and nobody said how
  'check', // done, and the person wanted to look at the result
  'problem', // it can't start until somebody does something
  'late', // its time passed while Score couldn't start it (decision 229)
] as const
export const TaskNeedKindSchema = z.enum(TASK_NEEDS)
export type TaskNeedKind = z.infer<typeof TaskNeedKindSchema>

/** The state in two or three words, where there is room for no more. */
export const TASK_NEED_WORDS: Readonly<Record<TaskNeedKind, string>> = {
  start: 'Waits for you',
  question: 'Has a question',
  partly: 'Partly done',
  couldnt: 'Couldn’t do it',
  failed: 'Broke off',
  unclear: 'Unclear end',
  check: 'Look at it',
  problem: 'Can’t go on',
  late: 'Its time passed',
}

export const TaskNeedSchema = z.object({
  kind: TaskNeedKindSchema,
  /** Why it stands here, in a sentence. */
  why: z.string(),
  /** With `question`: the answers the agent offers; the person may write another. */
  choices: z.array(z.string().min(1)),
  /** With `start`: the folders whose files brought words from outside to whoever gave it out (`outside-files.ts`). */
  folders: z.array(z.string().min(1)).optional(),
  /** With `start`: what makes it ask. */
  asks: z.enum(['outside', 'rule', 'chain', 'origin']).optional(),
  /** With `outside`: words from outside stand in a one-to-one with this agent. In a new chat there it gives work out without asking. */
  newChatWith: z.string().min(1).optional(),
})
export type TaskNeed = z.infer<typeof TaskNeedSchema>

/** Whose words a part of the opening is. `score`: Score's own, the same for every such task. The others stand open on the card. */
export const OPENING_KINDS = [
  'title',
  'text',
  'note', // what a task before it left (`task`)
  'comment', // written on the task by `by`
  'earlier', // what came of a try of another agent
  'change', // what the person wants changed
  'question', // what its agent asked last
  'answer', // by `by`
  'score',
] as const
export const OpeningPartSchema = z.object({
  kind: z.enum(OPENING_KINDS),
  /** Score's own words right in front of it; empty: none. */
  lead: z.string(),
  text: z.string(),
  /** The agent gets each line of it behind a “> ”, so that none reads as Score's or the person's. */
  quoted: z.boolean(),
  /** The id of the agent whose words these are, or `you`; null when nobody is known. Only of a note, a comment and an answer. */
  by: z.string().nullable().optional(),
  /** With `note`: the task that left it. */
  task: z.object({ key: z.string(), title: z.string() }).optional(),
  /** Somebody other than the person or Score wrote it, and words from the web, mail or other people had reached that work. */
  outside: z.boolean(),
})
export type OpeningPart = z.infer<typeof OpeningPartSchema>
/** All that the agent is told when the task starts, part by part. */
export const TaskOpeningSchema = z.array(OpeningPartSchema)
export type TaskOpening = z.infer<typeof TaskOpeningSchema>

/** Behind a mark in every line. */
export const markedLines = (text: string): string =>
  text
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n')
/** THE text of an opening: the server tells the agent this, so nothing it gets is missing from the parts. */
export const openingWords = (opening: readonly Omit<OpeningPart, 'outside'>[]): string =>
  opening
    .map(({ lead, text, quoted, task }) => {
      const words = task ? `${task.key}, ${task.title}:\n${text}` : text
      return lead + (quoted ? markedLines(words) : words)
    })
    .join('\n\n')

/** `give`: to another agent, which then starts. The others are actions of `POST /api/tasks/:taskId/actions`. */
export const TASK_BUTTONS = {
  start: 'Start',
  answer: 'Answer',
  unblock: 'Try again',
  give: 'Give to another agent',
  complete: 'Looks good',
  request_changes: 'Ask for a change',
  leave: 'Leave it',
} as const
export type TaskButton = keyof typeof TASK_BUTTONS

/** What the person can do about each need, the first one first. */
export const NEED_BUTTONS: Readonly<Record<TaskNeedKind, readonly TaskButton[]>> = {
  start: ['start', 'leave'],
  question: ['answer', 'give', 'leave'],
  partly: ['unblock', 'request_changes', 'give', 'leave'],
  couldnt: ['unblock', 'give', 'leave'],
  failed: ['unblock', 'give', 'leave'],
  unclear: ['complete', 'request_changes', 'unblock', 'leave'],
  check: ['complete', 'request_changes'],
  problem: ['unblock', 'give', 'leave'],
  late: ['unblock', 'leave'],
}
/** One that was missed is started, not tried again. */
export const needButton = (kind: TaskNeedKind, button: TaskButton): string =>
  kind === 'late' && button === 'unblock' ? 'Start now' : TASK_BUTTONS[button]

/** Work that a task gave out and waits for: what holds it, so that nobody wonders why nothing happens. */
export const TaskGaveOutSchema = z.object({
  id: z.string(),
  key: z.string(),
  /** It starts not before this time. */
  at: z.iso.datetime().nullable(),
  /** It waits for these tasks (`T-3`). */
  after: z.array(z.string()),
  /** It needs the person. */
  asks: z.boolean(),
  paused: z.boolean(),
})
export type TaskGaveOut = z.infer<typeof TaskGaveOutSchema>

/** The kinds of the word on a task's card; the last three only of a task Score keeps. */
export const TASK_BADGES = [
  ...(['changes_requested', 'starts_after', 'blocked', 'needs_you', 'triage'] as const),
  ...(['stopped', 'waits_for_work', 'asks_giver'] as const),
] as const

/** Of a `TaskSummary`, only of a task Score keeps. */
export const TASK_NEED_FIELDS = {
  /** The job its work is done in, once it has begun. */
  jobId: z.string().nullable().optional(),
  /** What its agent said of the last try. */
  outcome: TaskOutcomeSchema.nullable().optional(),
  /** What it needs from the person; null: nothing. */
  need: TaskNeedSchema.nullable().optional(),
  /** With `need` “start”: the chat of the agent that made it, where its card stands too. Absent for the main agent's: Home has it. */
  askedIn: z.string().min(1).optional(),
  /** With `need` “start”: which gift it is part of. All that one turn gave out is one card. */
  gift: z.string().min(1).optional(),
  /** Done, and nobody has opened its result yet. */
  resultNew: z.boolean().optional(),
  /** The person wants to look at the result before it counts as done. */
  check: z.boolean().optional(),
  /**
   * It has never begun, and an agent made it or words from outside are in it: it starts only below the whole text its agent gets,
   * with the version that was read (`seen`), also after it was left or marked done.
   */
  readFirst: z.boolean().optional(),
  /** Its own turns are over and it waits for work it gave out: that work, and what holds each of it. */
  gaveOut: z.array(TaskGaveOutSchema).optional(),
}

export const MAX_CHOICES = 6
export const CHOICE_CHARS = 200

/**
 * THE rule for what stands in Needs you, counted alike by the bell, the board, Home, the morning brief, Reports and Telegram; the
 * server asks its rows the same question (`NEEDS_PERSON`, `score-tasks/needs.ts`).
 */
export const taskNeedsPerson = (
  task: Pick<TaskSummary, 'column' | 'badge' | 'by' | 'need'>,
): boolean =>
  Boolean(task.need) ||
  task.column === 'needs_you' ||
  task.badge?.kind === 'blocked' ||
  // Nobody but the person looks at the results of Score's own tasks.
  (task.by === 'score' && task.column === 'in_review')
