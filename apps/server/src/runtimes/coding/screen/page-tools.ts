import { z } from 'zod'
import { BROWSER_KEYS } from '../../score/tools/types.ts'
import type { ScreenTool } from './types.ts'

// The tools as the models read them (decision 249). Short: they stand in every turn that has a screen.

export const PICTURES_A_TURN = 60
export const NO_MORE = `This turn has taken its ${PICTURES_A_TURN} pictures. Look without one.`
export const LARGEST = { width: 1920, height: 1200 } as const
export const WAIT_SECONDS = 30

const Ref = z.string().regex(/^e[0-9]{1,9}$/)
const One = z.string().trim().min(1).max(500)
const Some = z.string().trim().min(1).max(1000)

export const SEVERITIES = ['high', 'medium', 'low'] as const

export const INPUTS = {
  open: z.strictObject({
    path: z.string().min(1).max(2000).describe('Path in the app, such as /orders?open=1'),
    fresh: z
      .boolean()
      .default(false)
      .describe('Starts the app again first. For a change that it reads only at its start.'),
    new_data: z
      .boolean()
      .default(false)
      .describe('Starts the app again with a new database. What was put into the old one is gone.'),
  }),
  look: z.strictObject({
    picture: z.boolean().default(false).describe('Also a picture of what is visible now'),
  }),
  click: z.strictObject({ ref: Ref.describe('Such as e12, of the last look') }),
  type: z.strictObject({
    ref: Ref.describe('A field, such as e12, of the last look'),
    text: z.string().max(4000).describe('Takes the place of what is there'),
    enter: z.boolean().default(false).describe('Presses Enter afterwards'),
  }),
  key: z.strictObject({ key: z.enum(BROWSER_KEYS) }),
  back: z.strictObject({}),
  scroll: z.strictObject({
    by: z.int().min(-10_000).max(10_000).describe('Pixels, down when positive'),
  }),
  size: z.strictObject({
    width: z.int().min(320).max(LARGEST.width),
    height: z.int().min(320).max(LARGEST.height),
  }),
  wait: z.strictObject({
    seconds: z.number().min(0.1).max(WAIT_SECONDS).default(10),
    text: One.optional().describe('Ends as soon as this stands on the page'),
  }),
  errors: z.strictObject({}),
  report: z.strictObject({
    title: One.max(160).describe('What is wrong, in one short sentence'),
    severity: z.enum(SEVERITIES),
    steps: Some.describe('How to get there'),
    should_be: Some.describe('What it should be like'),
  }),
  seen_again: z.strictObject({
    finding: z.int().positive().describe('Its number'),
    fixed: z.boolean(),
  }),
} as const
export type ScreenInputs = { [K in keyof typeof INPUTS]: z.output<(typeof INPUTS)[K]> }
export type ScreenCall = {
  [K in keyof ScreenInputs]: { do: K } & ScreenInputs[K]
}[keyof ScreenInputs]

export const WORDS: Record<keyof typeof INPUTS, string> = {
  open: 'Opens a page of the app you work on, in a browser of your own. Score starts the app from the files as they are now, if it doesn’t run. Only this app can be reached.',
  look: `Reads the open page: its text, and what can be clicked or filled, each with a ref. With "picture" you also see it; at most ${PICTURES_A_TURN} pictures a turn, so look without one where words are enough.`,
  click: 'Clicks an element of the last look.',
  type: 'Writes into a field of the last look. Use made-up data only.',
  key: 'Presses a key.',
  back: 'Goes back to the page before.',
  scroll: 'Scrolls the page.',
  size: 'Shows the open page this wide and high from now on, such as 390 × 844 for a phone. Open a page first.',
  wait: `Waits a moment, or until a text stands on the page: at most ${WAIT_SECONDS} seconds a call.`,
  errors:
    'What went wrong on the pages since you last asked: errors of the console, of scripts and of requests.',
  report:
    'Notes something that is wrong on the open page, for the person and the other agents of this goal. Score adds the page, its width and a picture by itself, so have the page show it first.',
  seen_again:
    'Says whether something that was noted before is right now. Look at the page again first; Score adds a picture of the page as it is open.',
}

export const SCREEN_TOOLS: readonly ScreenTool[] = Object.entries(INPUTS).map(([name, input]) => ({
  ...{ name, input },
  description: WORDS[name as keyof typeof INPUTS],
}))
