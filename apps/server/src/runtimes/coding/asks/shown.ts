import { hidesKeyInJson } from '../../../redact-keys.ts'
import { redact } from '../../../redact.ts'
import { escapeUnseen, hiddenParts } from '../../score/tools/card.ts'
import type { Given } from './question-types.ts'

// What a card shows of a text, with its keys taken out (RT.CC-11). A redactor goes by names and shapes, so it also hides what
// only looks like a key: a line after `API_KEY=`, or anything between two marks of a key file. A person must never allow code
// they can't see, so only one unbroken word may be hidden; everything else is refused and nobody is asked.

const EXTRA_MAX_BYTES = 500

/** One word without anything a shell or a program could run; quotes at its ends, and `Bearer` before it, go with it. */
const KEY_LIKE = /^["']?(?:(?:Basic|Bearer) +)?[\w.~+/=:@%^*!?,#-]*["']?$/i

/** Whether all that was hidden of the text can only be keys. */
export function hidesOnlyKeys(real: string, redacted: string): boolean {
  if (real === redacted) return true
  const parts = hiddenParts(real, redacted)
  return parts !== null && parts.every(([start, end]) => KEY_LIKE.test(real.slice(start, end)))
}

/** Keys out first, then what can't be seen written out. Null: something else than a key would be hidden. */
export function shownText(text: string): { text: string; hides: boolean } | null {
  const safe = redact(text)
  if (!hidesOnlyKeys(text, safe)) return null
  return { text: escapeUnseen(safe), hides: safe !== text }
}

/** What else the tool was given, in one line; `null` when it can't be shown whole. */
export function extras(input: Given, known: readonly string[]): string | null {
  const rest = Object.fromEntries(Object.entries(input).filter(([name]) => !known.includes(name)))
  if (!Object.keys(rest).length) return ''
  const text = JSON.stringify(rest)
  if (redact(text) !== text || hidesKeyInJson(rest) || Buffer.byteLength(text) > EXTRA_MAX_BYTES)
    return null
  return escapeUnseen(text)
}
