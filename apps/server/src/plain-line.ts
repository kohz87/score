import { redactBounded } from './redact.ts'
import { plainOutput } from './runtimes/score/sandbox/clean-pieces.ts'
import { readableText } from './visible-text.ts'

/**
 * One line of a program's, a model's or a person's words for a person: cleaned before the search for keys, as a colour or a character that
 * nobody sees could hide one. Emoji, and the joiners that Persian or Hindi are written with, stay.
 */
export const plainLine = (text: string, bytes: number): string =>
  redactBounded(plainOutput(readableText(text)).replace(/\s+/g, ' ').trim(), bytes)
