import { redact } from '../../redact.ts'
import { redactNote } from './note.ts'

// A record of a kind Score doesn't know (decision 255). A program gets new kinds with any update, and one of them must not cost
// the answer of a whole turn. But it costs it unless it is plainly harmless: nobody can list what a new kind may hide, so every
// field has to be one that only says something, and its type may not tell of something done, of a result or of a bad end.

const TEXTS = new Set(['message', 'text', 'title', 'summary', 'details'])
const IDS = new Set(['id', 'uuid', 'session_id'])
const TIMES = /^(?:time|timestamp|(?:created|started|updated|completed|ended)_at)$/
const LEVELS = new Set(['debug', 'info', 'notice', 'warn', 'warning'])
const GOOD_END = new Set(['completed', 'complete', 'done', 'ok', 'success', 'succeeded'])
const UNDER_WAY = new Set(['in_progress', 'running', 'started', 'pending'])

/** How a word begins that tells of something done, of what came out, or of a bad end. */
const TELLS =
  /^(?:abort|accept|act|agent|allow|answer|appl|approv|blocked|call|cancel|chang|code$|command|comput|crash|creat|declin|delet|denied|denial|deny|diff|disconnect|edit|end|error|exce|exec|exit|expir|fail|fatal|file|final|finish|forbid|function|generat|guardian|halt|incomplet|install|interrupt|invo|kill|limit|los[st]|max|mcp|merg|modif|mov|operat|output|overflow|partial|patch|permi|process|push|reach|refus|reject|remov|renam|repl|request|respon|result|review|run|sandbox|script|search|shell|skip|stop|sub|task|terminat|time[do]|tool|truncat|unfinish|updat|us(?:e|ed|age)$|verdict|violat|work|writ|wrote)/
const TYPE = /^[A-Za-z][A-Za-z0-9_./-]*$/
/** "fileEdit" and "file_edit" in their words. */
const wordsOf = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
const tellsNothing = (type: unknown) =>
  typeof type === 'string' && TYPE.test(type) && !wordsOf(type).some((word) => TELLS.test(word))

const isPlain = (value: unknown) =>
  value === null || typeof value === 'string' || typeof value === 'number'
const oneOf = (names: ReadonlySet<string>, value: unknown) =>
  value === null || (typeof value === 'string' && names.has(value.toLowerCase()))

/** Every field but its type only says something. `over`: it says that it has ended, so its state has to be a good end. */
export const onlySays = (record: object, over = true): boolean =>
  Object.entries(record).every(([key, value]) => {
    if (key === 'type') return true
    if (key === 'level' || key === 'severity') return oneOf(LEVELS, value)
    if (key === 'status') return oneOf(GOOD_END, value) || (!over && oneOf(UNDER_WAY, value))
    return (TEXTS.has(key) || IDS.has(key) || TIMES.test(key)) && isPlain(value)
  })
export const isHarmless = (record: { type: string }, over = true): boolean =>
  tellsNothing(record.type) && onlySays(record, over)

const KIND_MAX = 48
/** The name of a kind as it may stand in a sentence: no content, not long. */
export function kindName(type: string): string {
  const clean = redact(type)
    .replace(/[^A-Za-z0-9_./-]+/g, ' ')
    .trim()
    .slice(0, KIND_MAX)
    .trim()
  return clean || 'without a name'
}

const MOST_NOTES = 5
const NOTICE_MAX = 300
export interface ParserNotes {
  /** Sentences for the person, under the answer. */
  person: string[]
  /** For Score's log only. */
  log: string[]
}
/** What a parser noticed beside the answer; each once, and not many. */
export function createNotes(program: string) {
  const person = new Set<string>()
  const log = new Set<string>()
  const add = (notes: Set<string>, text: string) => {
    if (notes.size < MOST_NOTES) notes.add(text)
  }
  return {
    unknown: (type: string) =>
      add(person, `${program} sent a kind of note Score doesn’t know: ${kindName(type)}.`),
    /** Words of the program itself that change nothing of the answer. */
    notice: (words: string, isForPerson: boolean) =>
      add(isForPerson ? person : log, `${program} notes: ${redactNote(words, NOTICE_MAX)}`),
    all: (): ParserNotes => ({ person: [...person], log: [...log] }),
  }
}
