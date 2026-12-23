import { APP_PONG_WITHIN_MS } from '@score/contract'
import type { StoppedFor } from './app-messages.ts'

// Every sentence about a running app: said to the person above it, or to the app itself.

export const TOO_MANY = 'Too many messages.'
export const ASK_FAILED = 'Score couldn’t ask the model. Try again.'
export const ONLY_LOOKING =
  'You are only looking at this version. It can ask a model once you use it.'

export const STOPPED: Record<StoppedFor, string> = {
  unknown: 'This app sends things Score doesn’t know. It was stopped.',
  flood: 'This app sends too many messages. It was stopped.',
}
export const SILENT = 'This app has stopped answering.'
export const NOT_LOADED = 'This app couldn’t be loaded.'
export const NOT_SAVED = 'Score couldn’t save what you did last in this app.'
export const NOT_GIVEN = 'Score couldn’t give this app its data.'
/** Beside the word “Paused”, in Score's own row: the app itself is not told why it gets nothing. */
export const APP_PAUSED = 'It asks no model and gets no new data until you resume everyone.'
export const COVERED = 'This app waits here until you have finished with Score.'
export const AWAY = 'This app is closed while Score asks you, and starts again afterwards.'

/** Longer than a page may take to answer, because it has to come over the network first. */
export const LOAD_WITHIN_MS = 3 * APP_PONG_WITHIN_MS

/** What an agent wrote, so that nobody takes it for Score's own words: it can't end the quotes. */
export const quoted = (text: string): string => `“${text.replace(/[“”„‟«»]/g, '"')}”`

/**
 * For the app's settings (lead, 2026-12-23, U3-1j): a tab opened from an app is empty, but would ask for the address when the
 * person loads it again.
 */
export const LINKS = 'Don’t open links from an app in a new tab.'
