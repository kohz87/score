import { redactBounded } from './redact.ts'
import { plainOutput } from './runtimes/score/sandbox/clean-pieces.ts'

/** One line of a program's or a model's words for a person: cleaned before the cut, as a colour could hide a key. */
export const plainLine = (text: string, bytes: number): string =>
  redactBounded(plainOutput(text).replace(/\s+/g, ' ').trim(), bytes)
