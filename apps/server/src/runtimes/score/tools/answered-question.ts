import { oneTimeYes, type AnsweredPart, type NamedThing } from '@score/contract'
import { z } from 'zod'
import { isObject, type Json } from '../../../net/mcp-json.ts'
import type { ServerQuestion } from './server-question.ts'

// A question of a connector's server that a person has read and answered for good (decision 228). Its whole text is kept, open
// only where it said exactly a name on the card for that call: a subject, a sender or a date, never an argument. Later it is
// filled with the names on the card of the call then, and has to be the server's question, letter for letter. No text is ever
// taken apart to find out what it says.

/** One text of a question, and where in the question it stands. Numbers and empty lists are here too, so nothing is left out. */
export interface QuestionPart {
  /** The keys that lead to it, with its kind. */
  at: string
  text: string
  /** A person reads it as a sentence: only there a value of the card may stand. */
  open: boolean
}
const PartsSchema = z.array(
  z.object({
    at: z.string(),
    text: z.array(z.union([z.string(), z.object({ open: z.string() })])),
  }),
)
export type QuestionPattern = z.infer<typeof PartsSchema>
export const PatternRow = z
  .string()
  .transform((text): unknown => JSON.parse(text))
  .pipe(PartsSchema)

const SENTENCES = new Set(['message', 'title', 'description'])
/** All of what the server sent, in its order. */
export function partsOf(question: Json): QuestionPart[] {
  const parts: QuestionPart[] = []
  const walk = (value: unknown, path: readonly (string | number)[]): void => {
    const inner: [string | number, unknown][] | null = Array.isArray(value)
      ? value.map((one, at) => [at, one])
      : isObject(value)
        ? Object.entries(value)
        : null
    if (inner && inner.length > 0) return inner.forEach(([key, one]) => walk(one, [...path, key]))
    const text = typeof value === 'string' ? value : JSON.stringify(value)
    const last = path.at(-1)
    parts.push({
      at: JSON.stringify([path, typeof value]),
      text,
      // What a choice is called stays as it was read.
      open: typeof value === 'string' && SENTENCES.has(String(last)) && !path.includes('oneOf'),
    })
  }
  walk(question, [])
  return parts
}

/** The names on the card for one call, each with that of its place. An argument is none: it may say what is done. */
export function valuesOf(call: { names: readonly NamedThing[] }): ReadonlyMap<string, string> {
  const values = new Map<string, string>()
  call.names.forEach((thing, at) => {
    for (const part of ['what', 'who', 'when'] as const) {
      const value = thing[part]
      if (value !== null) values.set(at === 0 ? part : `${part} ${at + 1}`, value)
    }
  })
  return values
}

/**
 * With a quote mark or a new line in it a value could end the place that it stands in, for whoever reads it. What only looks like
 * a mark counts too, and one too many costs no more than a question to the person.
 */
const BREAKS_OUT = [
  /[\p{Quotation_Mark}\p{Pi}\p{Pf}\p{Cc}\p{Zl}\p{Zp}]/u,
  // Every bracket but the plain ones: 《》 and ❮❯ are quote marks somewhere.
  /(?![()[\]{}])[\p{Ps}\p{Pe}]/u,
  // Accents that stand by themselves (` ´ ˝), which leaves out the colours of a skin.
  /(?![\u{1f3fb}-\u{1f3ff}])\p{Sk}|(?<![\p{L}\p{N}\p{M}])[\u0300-\u036f]|\u0315/u,
  // Primes, ditto marks and what else is punctuation: Armenian, Hebrew, the marks of old editions.
  /[\u2032-\u2037\u2057\u3003\u055a\u055b\u055d\u05f3\u05f4\u2e00-\u2e5d]/u,
  // Letters and signs with the look of one: ʹ ʺ ʼ, ❛ ❝, 🙶, ꞌ, ﾞ.
  /[\u02b9-\u02ff\u0374\u0559\u0674\u07f4\u07f5\u144a\u16cc\u275b-\u2760\ua78b\ua78c\uff9e\uff9f\u{1f676}-\u{1f678}]/u,
]
const VALUE_MIN = 3
const mayFill = (value: string) =>
  value.length >= VALUE_MIN && !BREAKS_OUT.some((marks) => marks.test(value))

/** Where `value` begins in the text, also where one overlaps the next. Two are enough to know. */
function placesIn(text: string, value: string): number[] {
  const found: number[] = []
  for (
    let at = text.indexOf(value);
    at !== -1 && found.length < 2;
    at = text.indexOf(value, at + 1)
  )
    found.push(at)
  return found
}
const LETTER = /[\p{L}\p{N}\p{M}_]/u
/** Not a piece of a longer word. */
const standsAlone = (text: string, from: number, to: number) =>
  !(from > 0 && LETTER.test(text[from - 1]!) && LETTER.test(text[from]!)) &&
  !(to < text.length && LETTER.test(text[to]!) && LETTER.test(text[to - 1]!))

/**
 * The question as it is kept; null: it can't be. A value of the card that the question says in a way that can't be told for
 * certain (twice, inside a word, in the name of a choice) would make it one that is never the same again, or one that says more.
 */
export function patternOf(
  { parts }: ServerQuestion,
  values: ReadonlyMap<string, string>,
): QuestionPattern | null {
  if (!parts) return null
  const holes: { part: number; from: number; to: number; open: string }[] = []
  for (const [open, value] of values) {
    if (value === '') continue
    const found = parts.flatMap(({ text }, part) =>
      placesIn(text, value).map((from) => ({ part, from, to: from + value.length, open })),
    )
    const [hole] = found
    if (!hole) continue
    const { text, open: may } = parts[hole.part]!
    if (found.length > 1 || !may || !mayFill(value) || !standsAlone(text, hole.from, hole.to))
      return null
    holes.push(hole)
  }
  holes.sort((a, b) => a.part - b.part || a.from - b.from)
  if (
    holes.some(
      (hole, i) => i > 0 && holes[i - 1]!.part === hole.part && holes[i - 1]!.to > hole.from,
    )
  )
    // prettier-ignore
    return null
  return parts.map(({ at, text }, part) => {
    const said: QuestionPattern[number]['text'] = []
    let from = 0
    for (const hole of holes) {
      if (hole.part !== part) continue
      if (hole.from > from) said.push(text.slice(from, hole.from))
      said.push({ open: hole.open })
      from = hole.to
    }
    if (from < text.length) said.push(text.slice(from))
    return { at, text: said }
  })
}

/** Whether the kept question, with the values of this call in its places, is this very question. */
export function isAnswered(
  { parts }: ServerQuestion,
  pattern: QuestionPattern,
  values: ReadonlyMap<string, string>,
): boolean {
  if (!parts || parts.length !== pattern.length) return false
  const used = new Set<string>()
  const same = pattern.every(({ at, text }, part) => {
    const whole: string[] = []
    for (const piece of text) {
      if (typeof piece === 'string') whole.push(piece)
      else {
        const value = values.get(piece.open)
        if (value === undefined || !mayFill(value)) return false
        used.add(value)
        whole.push(value)
      }
    }
    return parts[part]!.at === at && parts[part]!.text === whole.join('')
  })
  // A value that the question also says somewhere else could stand for something else there.
  return (
    same &&
    [...used].every((value) => parts.flatMap(({ text }) => placesIn(text, value)).length === 1)
  )
}

/** The names of the open places, each once. */
export const openPlaces = (patterns: readonly QuestionPattern[]): string[] => [
  ...new Set(
    patterns.flatMap((pattern) =>
      pattern.flatMap(({ text }) =>
        text.flatMap((one) => (typeof one === 'string' ? [] : [one.open])),
      ),
    ),
  ),
]

/** What can be kept of a question that a person is asked: null where it has no yes for this once. */
export const keepable = (question: ServerQuestion, values: ReadonlyMap<string, string>) =>
  oneTimeYes(question.fields) && patternOf(question, values)

const READ = new Set(['message', 'title', 'description', 'const', 'default'])
/** Its words for a person to read again: every sentence, and every choice with its name. */
export function wordsOfPattern(
  pattern: QuestionPattern,
  shown: (text: string) => string,
): AnsweredPart[] {
  return pattern.flatMap(({ at, text }) => {
    const [path, kind] = z.tuple([z.array(z.union([z.string(), z.number()])), z.string()]).parse(JSON.parse(at)) // prettier-ignore
    const last = path.at(-1)
    const list = path.at(-2)
    const read = READ.has(String(last)) || list === 'enum' || list === 'enumNames'
    if (kind !== 'string' || !read || text.length === 0) return []
    return [text.map((piece) => (typeof piece === 'string' ? shown(piece) : piece))]
  })
}
