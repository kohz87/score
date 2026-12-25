import type { ServerField, ServerOption } from '@score/contract'
import type { ElicitAnswer } from '../../../net/mcp-elicit.ts'
import { isObject, type Json } from '../../../net/mcp-json.ts'
import { redact } from '../../../redact.ts'
import { partsOf, type QuestionPart } from './answered-question.ts'
import { escapeUnseen } from './card.ts'

// What a connector's server asks a person (RT.R3-31), from its words to what a card can show. All of it is text of somebody
// else: it is never drawn as anything but letters, and what can't be shown as a few plain fields is declined.

export interface ServerQuestion {
  /** Its words as plain text, cut to a sane length. */
  words: string
  /** The words were longer than that. */
  cut: boolean
  fields: ServerField[]
  /** All that was sent, as it was sent; null: a card doesn't show it letter for letter (it was cut, or a key is hidden in it). */
  parts: QuestionPart[] | null
}
/** What goes back to the server. `why`: what the model and the card are told about a no. */
export interface ServerSaid {
  answer: ElicitAnswer
  why: string | null
}
export type ReadQuestion = { ok: true; question: ServerQuestion } | { ok: false; why: string }

export const WORDS_MAX = 1200
const LABEL_MAX = 80
const FIELDS_MAX = 5
const OPTIONS_MAX = 10
const TEXT_MAX = 500
/** Of a question as it comes. A longer one is no question, and nothing reads it. */
const RAW_MAX = 100_000
/** Of a text before anything looks for marks or keys in it: some patterns read a text again from many of its places. */
const READ_MAX = 6000
/** Of a value as it goes back: a longer one is no choice that a person was shown. */
const VALUE_MAX = 500

export const NO_SECRETS =
  'The server asked for something like a password, a key or a code. Score never passes such a thing on, so it declined.'
export const NOT_SIMPLE =
  'The server asked for something that Score can’t show as a simple question, so it declined.'
export const NOT_KNOWN =
  'The question of the server holds something that Score doesn’t know how to show, so it declined.'
export const NO_LINKS =
  'The server wanted the person to open a page of its own. Score doesn’t do that, so it declined.'

/** One field too many is declined rather than one too few. Torn and joined spellings count too. */
const SECRET =
  /pass\W*(?:word|wort|phrase|code|wd)|\bpwd\b|secret|token|credential|private\W*key|(?:api|access|auth|security|recovery|license|encryption|signing)\W*key|\bkey\b|\bpin\b|\botp\b|\btotp\b|\bcvv\b|\bcvc\b|\b[2m]fa\b|one\W*time\W*(?:code|pass)|verification\W*code|security\W*(?:code|number|answer)|\bssn\b|(?:card|account)\W*number|\biban\b|bearer|authori[sz]ation|cookie/i
const spaced = (text: string) =>
  text.replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2').replace(/[_-]+/g, ' ')

/**
 * Markdown as plain text. A link keeps its address beside its words, so none can hide; what looks like HTML stays as the
 * letters it is made of.
 */
export function plainWords(text: string): string {
  const flat = cutFirst(text)
    .replace(/\r\n?/g, '\n')
    // An address in brackets after its words, with its title. No part of it can also be read as the next one.
    .replace(/!?\[([^[\]\n]{0,300})\]\(<?([^()\s<>]{1,2000})>?( [^()\n]{0,300})?\)/g, '$1 ($2$3)')
    .replace(/^[^\S\n]{0,3}#{1,6}[^\S\n]+/gm, '')
    .replace(/(\*\*|__)(?=\S)([^\n]{1,300}?)\1/g, '$2')
    .replace(/`([^`\n]{1,300})`/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return escapeUnseen(redact(flat))
}
/** Without the word that the cut went through: half a key has no shape. What was cut is never taken for whole. */
function cutFirst(text: string): string {
  if (text.length <= READ_MAX) return text
  const [blank, line] = [' ', '\n'].map((gap) => text.lastIndexOf(gap, READ_MAX - 1))
  return text.slice(0, Math.max(blank!, line!) + 1)
}
const oneLine = (text: string) => plainWords(text).replace(/\s+/g, ' ').trim()
const cutTo = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).replace(/[\ud800-\udbff]$/, '')}…` : text

const isText = (value: unknown): value is string => typeof value === 'string'
const ALWAYS = /always|every\W*time|remember|for\W*ever|don.?t\W*ask|from\W*now\W*on/i

function optionsOf(values: readonly unknown[], names: unknown): ServerOption[] | null {
  if (!values.length || values.length > OPTIONS_MAX) return null
  if (names !== undefined && (!Array.isArray(names) || names.length !== values.length)) return null
  const options: ServerOption[] = []
  for (const [at, value] of values.entries()) {
    const name: unknown = Array.isArray(names) ? names[at] : value
    if (!isText(value) || !isText(name)) return null
    if (value.length > VALUE_MAX || name.length > VALUE_MAX) return null
    const label = oneLine(name) || oneLine(value)
    // A choice that was cut could be another one than the person reads.
    if (label === '' || label.length > LABEL_MAX) return null
    options.push({ value, label, always: ALWAYS.test(spaced(value)) || ALWAYS.test(label) })
  }
  if (new Set(options.map(({ value }) => value)).size !== options.length) return null
  // Two that look the same: nobody could tell what they press.
  if (new Set(options.map(({ label }) => label.toLowerCase())).size !== options.length) return null
  // What counts once stands before what counts for later.
  return [...options.filter(({ always }) => !always), ...options.filter(({ always }) => always)]
}

const ABOUT = ['type', 'title', 'description', 'default']
/** All that a field of its kind may hold. Anything else would be sent to the person and not shown. */
const KNOWN: Record<ServerField['kind'], readonly string[]> = {
  choice: ['enum', 'enumNames', 'oneOf'],
  yes_no: [],
  text: ['minLength', 'maxLength'],
  number: ['minimum', 'maximum'],
}
const only = (object: Json, known: readonly string[]) =>
  Object.keys(object).every((key) => known.includes(key))
/** Each of them is a text, where it is there. */
const texts = (object: Json, ...keys: string[]) =>
  keys.every((key) => object[key] === undefined || isText(object[key]))

const LENGTHS = ['minLength', 'maxLength'] as const
const whole = (value: unknown, or: number) =>
  Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : or

function fieldOf(key: string, asked: unknown, required: boolean): ServerField | null {
  if (!isObject(asked) || key === '' || key.length > 200) return null
  const { type, title, enum: values, enumNames, oneOf, minimum, maximum } = asked
  const name = isText(title) && title.trim() !== '' ? title : spaced(key)
  const label = cutTo(oneLine(name), LABEL_MAX)
  const known = { key, label, required }
  if (type === 'string' && Array.isArray(values)) {
    // Two lists of choices: only one could be shown.
    if (oneOf !== undefined) return null
    const options = optionsOf(values, enumNames)
    return options && { kind: 'choice', ...known, options }
  }
  if (type === 'string' && Array.isArray(oneOf)) {
    if (values !== undefined || enumNames !== undefined) return null
    if (
      !oneOf.every(
        (one) =>
          isObject(one) &&
          only(one, ['const', 'title', 'description']) &&
          texts(one, 'description'),
      )
    )
      return null
    const options = optionsOf(
      oneOf.map((one) => one['const']),
      oneOf.map((one) => one['title']),
    )
    return options && { kind: 'choice', ...known, options }
  }
  if (type === 'boolean') return { kind: 'yes_no', ...known }
  if (type === 'string') {
    const [min, max] = LENGTHS.map((one, at) => whole(asked[one], at === 0 ? 0 : TEXT_MAX))
    if (min! > TEXT_MAX || max! < 1 || min! > max!) return null
    return { kind: 'text', ...known, min: min!, max: Math.min(max!, TEXT_MAX) }
  }
  if (type === 'number' || type === 'integer') {
    const limit = (value: unknown) =>
      typeof value === 'number' && Number.isFinite(value) ? value : null
    return {
      ...{ kind: 'number', ...known, whole: type === 'integer' },
      ...{ min: limit(minimum), max: limit(maximum) },
    } as ServerField
  }
  return null
}

/** What a suggested answer is worth showing for: one that is a choice or a number stands on the card already, or is no answer. */
function suggested(field: ServerField, asked: Json): string | null | undefined {
  const { default: given } = asked
  if (given === undefined) return null
  if (field.kind === 'text') return isText(given) ? `Suggested: ${given}` : undefined
  if (field.kind === 'choice')
    return field.options.some(({ value }) => value === given) ? null : undefined
  return typeof given === (field.kind === 'yes_no' ? 'boolean' : 'number') ? null : undefined
}
/** What a field and its choices say beside their names, in its order. */
function saidBy(field: ServerField, asked: Json): string[] {
  const { title, description, oneOf } = asked
  const options = (Array.isArray(oneOf) ? oneOf.filter(isObject) : []).flatMap((one) =>
    isText(one['description'])
      ? [`${String(one['title'] ?? one['const'])}: ${one['description']}`]
      : [],
  )
  return [
    ...(isText(title) && oneLine(title).length > LABEL_MAX ? [title] : []),
    ...[description, suggested(field, asked)].filter(isText),
    ...options,
  ]
}

/** What was asked, or why it is declined, in a sentence for the person and the model. No word of the server is in that. */
export function readQuestion(params: unknown): ReadQuestion {
  const no = (why: string): ReadQuestion => ({ ok: false, why })
  if (!isObject(params)) return no(NOT_SIMPLE)
  const { mode = 'form', message, requestedSchema: schema, _meta: aside } = params
  if (mode === 'url') return no(NO_LINKS)
  if (mode !== 'form' || !isText(message) || !isObject(schema)) return no(NOT_SIMPLE)
  if (message.length > RAW_MAX) return no(NOT_SIMPLE)
  if (!only(params, ['mode', 'message', 'requestedSchema', '_meta'])) return no(NOT_KNOWN)
  const { type, properties, required = [], title, description, $schema: dialect } = schema
  if (type !== 'object' || !isObject(properties)) return no(NOT_SIMPLE)
  if (!Array.isArray(required) || !required.every(isText)) return no(NOT_SIMPLE)
  if (!only(schema, ['$schema', 'type', 'title', 'description', 'properties', 'required', 'additionalProperties'])) return no(NOT_KNOWN) // prettier-ignore
  if (!texts(schema, 'title', 'description')) return no(NOT_KNOWN)
  if (typeof (schema['additionalProperties'] ?? false) !== 'boolean') return no(NOT_KNOWN)
  if (dialect !== undefined && !(isText(dialect) && DIALECT.test(dialect))) return no(NOT_KNOWN)
  const keys = Object.keys(properties)
  if (keys.length < 1 || keys.length > FIELDS_MAX) return no(NOT_SIMPLE)
  if (required.some((key) => !keys.includes(key))) return no(NOT_SIMPLE)
  const said = [message, title, description].filter(isText)
  if (said.slice(1).some((text) => text.length > READ_MAX)) return no(NOT_SIMPLE)
  const wantsSecret = said.some((text) => SECRET.test(spaced(text)))
  const fields: ServerField[] = []
  for (const key of keys) {
    const asked = properties[key]
    const about = isObject(asked)
      ? [key, asked['title'], asked['description'], asked['format'], asked['default']].filter(
          isText,
        )
      : [key]
    if (about.some((text) => text.length > READ_MAX)) return no(NOT_SIMPLE)
    if (about.some((text) => SECRET.test(spaced(text)))) return no(NO_SECRETS)
    const field = fieldOf(key, asked, required.includes(key))
    if (!field || !isObject(asked)) return no(NOT_SIMPLE)
    if (!only(asked, [...ABOUT, ...KNOWN[field.kind]])) return no(NOT_KNOWN)
    if (!texts(asked, 'title', 'description')) return no(NOT_KNOWN)
    if (suggested(field, asked) === undefined) return no(NOT_KNOWN)
    // Words that ask for a key beside a field to write into.
    if ((field.kind === 'text' || field.kind === 'number') && wantsSecret) return no(NO_SECRETS)
    fields.push(field)
    said.push(...saidBy(field, asked))
  }
  const whole = said.filter((text) => text.trim() !== '').join('\n\n')
  const words = plainWords(whole)
  if (words === '') return no(NOT_SIMPLE)
  // Measured before anything is taken out: what stands behind six thousand empty lines is cut off too.
  const cut = whole.length > READ_MAX || words.length > WORDS_MAX
  return {
    ok: true,
    question: {
      ...{ words: cutTo(words, WORDS_MAX), cut, fields },
      parts: cut || aside !== undefined ? null : shownParts({ message, requestedSchema: schema }),
    },
  }
}
const DIALECT = /^https?:\/\/json-schema\.org\/[\w./#-]{0,60}$/
/** Null: a card hides something of it. */
function shownParts(question: Json): QuestionPart[] | null {
  const parts = partsOf(question)
  return parts.every(({ at, text }) => redact(text) === text && redact(at) === at) ? parts : null
}
