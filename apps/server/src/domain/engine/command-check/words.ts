import { normalise } from './normalise.ts'

/** One word of a command, as the shell would read it. */
export interface Word {
  /** As written. */
  raw: string
  /** Without quotes and backslashes; variables and substitutions stay as written. */
  value: string
  quoted: boolean
  /** Holds a variable or a substitution. */
  expands: boolean
  /** Holds a substitution, whose text is read as commands of its own. */
  hides: boolean
  /** What is after the last slash can't be known by reading: a variable, a substitution, `r?`, `{rm,-rf}`. */
  unsure: boolean
}

/** An operator with no command of its own: `>`, `<<`. */
export interface Operator {
  op: string
  /** The text of a heredoc. */
  body?: string
}
export type Item = Word | Operator

/** One simple command and what ends it. */
export interface Command {
  items: Item[]
  raw: string
  end: string
  /** After `&&` in `[[ … ]]`: bash compares it, and a shell without `[[` never gets there. Its name may be a variable. */
  compared?: true
}

const ESCAPES: Readonly<Record<string, string>> = {
  n: '\n',
  t: '\t',
  r: '\r',
  e: '\u001b',
  a: '\u0007',
}
/** `$'\x72m'` is `rm`. */
export const decode = (text: string): string =>
  text.replace(
    /\\(?:x([0-9a-f]{1,2})|u([0-9a-f]{1,4})|([0-7]{1,3})|([\s\S]))/gi,
    (_, hex: string, wide: string, octal: string, letter: string) => {
      if (letter) return ESCAPES[letter] ?? letter
      return String.fromCharCode(octal ? parseInt(octal, 8) : parseInt(hex ?? wide, 16))
    },
  )

/** Ends the reading: deeper than the limit. */
export class TooDeep extends Error {}

export const isWord = (item: Item): item is Word => 'value' in item

/** What a substitution or a default gives when it can be read off: `$(echo rm)`, `${x:-rm}`, `${x/a/rm}`. */
const readOff = (value: string): string =>
  value
    .replace(
      /(?:\$\(|`)\s*(?:echo(?:\s+-[neE]+)*|printf(?:\s+["']?%s["']?)?)\s+["']?([\w./:@%+=,-]+)["']?\s*[)`]/g,
      '$1',
    )
    .replace(/\$\{[^}:/${\s]+(?::-|\/[^}/${]*\/)([^}${]*)\}/g, '$1')

/**
 * The program a word names: no path, lower case, without disguises. `rest` is what `$IFS` hides behind it: `rm${IFS}-rf` is
 * two words to the shell.
 */
export function programOf(value: string): { name: string; rest: string } {
  if (/^[\w.+-]+$/.test(value)) return { name: value.toLowerCase(), rest: '' }
  const plain = readOff(normalise(value))
  const space = plain.search(/\s/)
  const first = space < 0 ? plain : plain.slice(0, space)
  return {
    name: first.slice(first.lastIndexOf('/') + 1).toLowerCase(),
    rest: space < 0 ? '' : plain.slice(space),
  }
}

const SIMPLE = /^[\w./:@%+=,~${}-]+$/

/**
 * A word for the patterns. Quotes that hide nothing go (`"-rf"`); a word that needs them keeps one pair around it, so that a
 * pattern still sees one word. With `bare`, quoted text and substitutions become `_`.
 */
export function shown(word: Word, bare: boolean): string {
  if (bare && word.hides) return '_'
  if (!word.quoted) return word.value
  if (word.value === '') return ''
  if (SIMPLE.test(word.value)) return word.value
  if (bare) return "'_'"
  const quote = word.expands ? '"' : "'"
  return quote + word.value.replace(/["'`\\\r\n]/g, ' ') + quote
}
