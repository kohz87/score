import { createHash } from 'node:crypto'
import { redactKeys } from '../../redact-keys.ts'
import { promptLine } from '../../visible-text.ts'
import { parseNote } from '../note.ts'

// The lines of a memory note: what a fact is, whatever mark stands in front of it.

const LINE_END = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/
const MARK = /^(?:[-*+]|\d+[.)]) (?:\[[ xX]\] )?/

export const linesOf = (text: string): string[] => text.split(LINE_END)

/** A line without its mark and without what nobody sees: two that read the same are the same. */
export const factOf = (line: string): string => promptLine(line).replace(MARK, '')

export const factsOf = (raw: string): string[] =>
  linesOf(parseNote(raw).body)
    .map(factOf)
    .filter((fact) => fact !== '')

export const hashOfFact = (fact: string): string =>
  createHash('sha256').update(fact).digest('hex').slice(0, 32)

/** The note without each line that says this. Everything else keeps every character. */
export function withoutFact(raw: string, hash: string): string {
  const { prefix, body } = parseNote(raw)
  const kept = body
    .split(/(?<=\n)/)
    .filter((line) => factOf(line) === '' || hashOfFact(factOf(line)) !== hash)
  return prefix + kept.join('')
}

/** Also as a model would get it: a key can be broken up by characters that are left out there. */
export const holdsKey = (text: string): boolean => {
  const shown = linesOf(text).map(promptLine).join('\n')
  return redactKeys(text) !== text || redactKeys(shown) !== shown
}

const CUT = 80
const quoted = (fact: string): string => {
  const letters = Array.from(fact)
  return `“${letters.length > CUT ? `${letters.slice(0, CUT).join('')}…` : fact}”`
}

/** What a change was, in the words of the note's history. `before`: null for the first version. */
export function changeWords(before: string | null, after: string): string {
  if (before === null) return 'Wrote the note'
  const [old, now] = [factsOf(before), factsOf(after)]
  const [had, has] = [new Set(old), new Set(now)]
  const added = now.filter((fact) => !had.has(fact))
  const gone = old.filter((fact) => !has.has(fact))
  const [first, lost] = [added[0], gone[0]]
  const more = (count: number) => (count > 1 ? ` and ${count - 1} more` : '')
  if (first !== undefined && lost !== undefined)
    return `Corrected ${quoted(first)}${more(added.length)}`
  if (first !== undefined) return `Added ${quoted(first)}${more(added.length)}`
  if (lost !== undefined) return `Took out ${quoted(lost)}${more(gone.length)}`
  return 'Changed its properties or its layout'
}
