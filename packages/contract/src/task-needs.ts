import { z } from 'zod'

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
}

export const TaskNeedSchema = z.object({
  kind: TaskNeedKindSchema,
  /** Why it stands here, in a sentence. */
  why: z.string(),
  /** With `question`: the answers the agent offers; the person may write another. */
  choices: z.array(z.string().min(1)),
})
export type TaskNeed = z.infer<typeof TaskNeedSchema>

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
}

export const MAX_CHOICES = 6
export const CHOICE_CHARS = 200
