import { z } from 'zod'
import { DESKTOP_INPUTS, DESKTOP_WORDS, type DesktopDoes } from '../../../desks/desktop/actions.ts'
import { INPUTS, PICTURES_A_TURN, WAIT_SECONDS, WORDS } from './page-tools.ts'
import type { ScreenTool } from './types.ts'

// The same tool server with a Linux desktop behind it (decision 263), as the models read it.

const APP_INPUTS = {
  open_app: INPUTS.open,
  wait: z.strictObject({ seconds: z.number().min(0.1).max(WAIT_SECONDS).default(5) }),
  report: INPUTS.report,
  seen_again: INPUTS.seen_again,
} as const
type AppInputs = { [K in keyof typeof APP_INPUTS]: z.output<(typeof APP_INPUTS)[K]> }
export type AppCall = { [K in keyof AppInputs]: { do: K } & AppInputs[K] }[keyof AppInputs]

const APP_WORDS: Record<keyof typeof APP_INPUTS, string> = {
  open_app:
    'Opens a page of the app you work on in Chrome on your desktop. Score starts the app from the files as they are now, if it doesn’t run. Nothing but this app can be reached.',
  wait: `Waits a moment, at most ${WAIT_SECONDS} seconds a call. Look afterwards.`,
  report:
    'Notes something that is wrong in the app, for the person and the other agents of this goal. Score adds the page you opened last and a picture of the desktop, so have it show the fault first.',
  seen_again: WORDS.seen_again,
}
const OWN: Record<DesktopDoes, string> = {
  ...DESKTOP_WORDS,
  look: `${DESKTOP_WORDS.look} At most ${PICTURES_A_TURN} pictures a turn.`,
}

const listed = <K extends string>(inputs: Record<K, z.ZodType>, words: Record<K, string>) =>
  (Object.keys(inputs) as K[]).map((name) => ({
    ...{ name, input: inputs[name], description: words[name] },
  }))
export const DESKTOP_TOOLS: readonly ScreenTool[] = [
  ...listed(APP_INPUTS, APP_WORDS),
  ...listed(DESKTOP_INPUTS, OWN),
]
