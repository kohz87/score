import { canonicalJson, sha256 } from '../../runtimes/score/tools/digest.ts'

// What an answer says about one thing in it, for knowing it again (RT.U5-1, step C). A list changes with everything in it, so
// only the part that is about the thing counts. Pure.

/** Hashes of what was read about a source, by the way it was read. */
export type Pieces = Readonly<Record<string, string>>

/** A thing's own name stands alone: `T-1` isn't in `T-12`. */
export function names(text: string, id: string): boolean {
  if (id === '') return false
  for (let at = text.indexOf(id); at >= 0; at = text.indexOf(id, at + 1)) {
    const [before, after] = [text[at - 1] ?? ' ', text[at + id.length] ?? ' ']
    if (!/[\p{L}\p{N}_-]/u.test(before) && !/[\p{L}\p{N}_-]/u.test(after)) return true
  }
  return false
}

/** Null: there is no JSON in it. Tools put a line or two of their own around it. */
export function jsonIn(text: string): unknown {
  // Whichever begins first is the whole: a list of one thing isn't that thing.
  const found = ['{}', '[]']
    .map(([open, close]) => [text.indexOf(open!), text.lastIndexOf(close!)] as const)
    .filter(([from, to]) => from >= 0 && to > from)
    .sort(([a], [b]) => a - b)
  for (const [from, to] of found) {
    try {
      return JSON.parse(text.slice(from, to + 1)) as unknown
    } catch {
      // Not from here.
    }
  }
  return null
}

/** The smallest object that has the id as a value of its own. */
export function objectOf(value: unknown, id: string): object | null {
  if (typeof value !== 'object' || value === null) return null
  const inside = Object.values(value) as unknown[]
  for (const one of inside) {
    const found = objectOf(one, id)
    if (found) return found
  }
  return !Array.isArray(value) && inside.includes(id) ? value : null
}

/** Null: this answer isn't about it. */
export function pieceOf(text: string, id: string): string | null {
  if (!names(text, id)) return null
  const object = objectOf(jsonIn(text), id)
  if (object) return sha256(canonicalJson(object))
  // Text: the paragraphs that name it.
  return sha256(text.split(/\n\s*\n/).filter((part) => names(part, id)).join('\n\n')) // prettier-ignore
}

/**
 * Whether a source changed between two times it was read. Only the same way of reading can tell: what was read another way each
 * time counts as unchanged, so a source that was put away stays away.
 */
export const changed = (before: Pieces, after: Pieces): boolean =>
  Object.entries(after).some(([how, hash]) => before[how] !== undefined && before[how] !== hash)
