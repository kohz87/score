import type { CopyItem } from '@score/contract'
import { redactKeys } from '../../redact-keys.ts'
import { noteText } from '../score-agents/memory-rows.ts'
import { factOf } from '../../knowledge/memory/lines.ts'
import { hashOf, idMaker, itemOf, labelOf } from './plan-items.ts'

/** What a copy may bring, in characters; `total` is all facts of an agent together, those it has included. */
export const COPY_LIMITS = { entry: 2000, entries: 60, total: 8000 } as const

export interface PlannedNote {
  id: string
  about: 'work' | 'person'
  /** One text, or the parts of a long one in their order: each becomes a note. */
  texts: string[]
}

const lengthOf = (text: string): number => Array.from(text).length

/** Where to split, best first: between paragraphs, lines, sentences, words. */
const BREAKS = [/\n[^\S\n]*\n/g, /\n/g, /(?<=[.!?])\s/g, /\s/g]

function lastBreak(head: string): number {
  for (const pattern of BREAKS) {
    const at = [...head.matchAll(pattern)].at(-1)?.index ?? 0
    if (at > 0) return at
  }
  return head.length
}

/** Parts of at most `max` characters. Only white space between two of them is lost. */
export function splitNote(text: string, max: number = COPY_LIMITS.entry): string[] {
  const parts: string[] = []
  let rest = text.trim()
  while (lengthOf(rest) > max) {
    const head = Array.from(rest).slice(0, max).join('')
    // A break right after the head counts too.
    const at = /^\s/.test(rest.slice(head.length)) ? head.length : lastBreak(head)
    parts.push(rest.slice(0, at).trim())
    rest = rest.slice(at).trim()
  }
  return rest === '' ? parts : [...parts, rest]
}

/** The line a prompt would hold: `addNote` refuses a note by it too, and one refused note would undo the whole move. */
const asLine = (text: string): string =>
  text
    .replace(/[\s\u0085]+/g, ' ')
    .replace(/[\p{Cc}\p{Cf}\p{Co}\p{Default_Ignorable_Code_Point}]/gu, '')
    .trim()

function refusal(texts: readonly string[]): string | null {
  if (texts.length === 0 || texts.some((text) => asLine(text) === ''))
    return 'There is nothing in it that can be read.'
  if ([...texts, ...texts.map(asLine)].some((text) => redactKeys(text) !== text))
    return 'This looks like a key or password. Score doesn’t keep those in memory.'
  return null
}

/** `have`: the facts the agent has in Score already, each as one line. All that are copied fit in together. */
export function planNotes(
  found: readonly { about: 'work' | 'person'; text: string }[],
  have: readonly string[],
): { notes: PlannedNote[]; items: CopyItem[] } {
  const known = new Set(have)
  let entries = known.size
  let total = [...known].reduce((sum, text) => sum + lengthOf(text), 0)
  const id = idMaker()
  const notes: PlannedNote[] = []
  const items = found.map(({ about, text }) => {
    const shown = { id: id(`note-${hashOf(`${about}\n${text}`)}`), label: labelOf(text), text }
    const clean = noteText(text)
    // Hopeless ones aren't split first.
    if (lengthOf(clean) > COPY_LIMITS.total)
      return itemOf(shown, 'left', ['There is no more room.'])
    const texts = splitNote(clean)
    const refused = refusal(texts)
    if (refused !== null) return itemOf(shown, 'left', [refused])
    // As they will stand there, so that a second look counts the same.
    const added = [...new Set(texts.map(factOf))].filter((part) => !known.has(part))
    const size = added.reduce((sum, part) => sum + lengthOf(part), 0)
    if (entries + added.length > COPY_LIMITS.entries || total + size > COPY_LIMITS.total)
      return itemOf(shown, 'left', ['There is no more room.'])
    entries += added.length
    total += size
    for (const part of added) known.add(part)
    notes.push({ id: shown.id, about, texts })
    const cleaned = clean !== text.trim()
    return itemOf(shown, cleaned || texts.length > 1 ? 'changed' : 'copied', [
      texts.length > 1
        ? `A fact has at most ${COPY_LIMITS.entry} characters, so this one becomes ${texts.length} of them.`
        : null,
      cleaned ? 'Characters that nobody can see were taken out.' : null,
      added.length === 0 ? 'Score has this note already.' : null,
    ])
  })
  return { notes, items }
}
