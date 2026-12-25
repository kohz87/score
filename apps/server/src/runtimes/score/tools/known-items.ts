import type { CallArgument, NamedThing } from '@score/contract'
import { isObject } from '../../../net/mcp-json.ts'
import { jsonWithoutKeys } from '../../../redact-keys.ts'
import { redact, redactValue } from '../../../redact.ts'
import { thingsOf } from '../actions/next-ones.ts'
import { escapeUnseen } from './card.ts'
import { plain } from './plain.ts'

// What a run read from a connector about the things its later calls name only by an id: a mail's subject, sender and date. It
// makes a line of a card that a person recognises (RT.R3-31). These are words of others, so each part stays by itself; what they
// don't stand for is shown as the argument it is.

const ITEMS_MAX = 2000
const PART_MAX = 100
/** Of a text as the server sent it, before anything reads it more than once. */
const RAW_MAX = 1000
const DEEPEST = 8
const IDS =
  /^(?:id|(?:thread|message|event|file|item|ticket|issue|conversation|page|record|task)_?id)$/i
const NAMES = {
  what: ['subject', 'title', 'summary', 'name'],
  who: ['from', 'sender', 'organizer', 'author', 'owner'],
  when: ['date', 'internalDate', 'sentAt', 'sent_at', 'receivedAt', 'start', 'updated', 'created'],
} as const

type Json = Record<string, unknown>
const shown = (text: string) => {
  const line = escapeUnseen(redact(plain(text)))
  return line.length > PART_MAX ? `${line.slice(0, PART_MAX - 1).toWellFormed()}…` : line
}
/** Without the word that the cut went through: half a key has no shape. */
const cutFirst = (text: string) =>
  text.length > RAW_MAX ? text.slice(0, text.lastIndexOf(' ', RAW_MAX) + 1) : text
/** A text, a time in milliseconds as Gmail gives it, or the one text in an object (`{name, email}`, `{dateTime}`). */
function textOf(value: unknown, time: boolean): string {
  if (
    typeof value === 'number' ||
    (time && typeof value === 'string' && /^\d{12,14}$/.test(value))
  ) {
    const at = new Date(Number(value))
    return time && Number.isFinite(at.getTime()) ? at.toISOString() : ''
  }
  if (typeof value === 'string') return value
  if (!isObject(value)) return ''
  const known = ['name', 'displayName', 'email', 'address', 'dateTime', 'date'].map(
    (key) => value[key],
  )
  return known.find((one): one is string => typeof one === 'string' && one !== '') ?? ''
}

/** Mail as Gmail itself gives it has these in a list. */
const headersOf = (item: Json): Json => {
  const list = isObject(item['payload']) ? item['payload']['headers'] : item['headers']
  if (!Array.isArray(list)) return {}
  return Object.fromEntries(
    list
      .filter(isObject)
      .map(({ name, value }) => [typeof name === 'string' ? name.toLowerCase() : '', value]),
  )
}

/** As the server sent them, only cut: they are made ready to be shown when a card needs them. */
function describe(item: Json): NamedThing | null {
  const from = { ...headersOf(item), ...item }
  const [what, who, when] = (['what', 'who', 'when'] as const).map((part) => {
    for (const key of NAMES[part]) {
      const text = cutFirst(textOf(from[key], part === 'when'))
      if (text.trim() !== '') return text
    }
    return null
  })
  return what ? { what, who: who ?? null, when: when ?? null } : null
}
function ready({ what, who, when }: NamedThing): NamedThing | null {
  const [name, by, at] = [what, who, when].map((text) => (text && shown(text)) || null)
  return name ? { what: name, who: by ?? null, when: at ?? null } : null
}

/** What a card shows of a call before anybody opens it. */
export interface CallWords {
  names: NamedThing[]
  /** Every argument that `names` doesn't stand for, whole. */
  args: CallArgument[]
}
/** The arguments one by one, without `but`. A secret goes by the name it stands under. */
export function argumentsOf(args: Json, but: string | null = null): CallArgument[] {
  const rest = Object.fromEntries(Object.entries(args).filter(([key]) => key !== but))
  return Object.entries(redactValue(rest) as Json).map(([name, value]) => ({
    name: escapeUnseen(name),
    value: escapeUnseen(typeof value === 'string' ? value : redact(jsonWithoutKeys(value))),
  }))
}

export interface KnownItems {
  /** What a server answered to a call of the run. */
  read(run: { runId: string; serverId: string }, result: unknown): void
  wordsOf(run: { runId: string; serverId: string }, args: Json): CallWords
  forget(runId: string): void
}

export function createKnownItems(): KnownItems {
  /** Null: the server said two different things about it, so neither counts. */
  const runs = new Map<string, Map<string, NamedThing | null>>()

  const note = (items: Map<string, NamedThing | null>, key: string, item: NamedThing) => {
    const before = items.get(key)
    if (before === undefined && items.size < ITEMS_MAX) items.set(key, item)
    // The same mail may be told with another date or a longer sender.
    else if (before !== undefined && before?.what !== item.what) items.set(key, null)
  }
  const walk = (value: unknown, found: (id: string, item: NamedThing) => void, depth = 0): void => {
    if (depth > DEEPEST || typeof value !== 'object' || value === null) return
    if (isObject(value)) {
      const ids = Object.entries(value).filter(
        (entry): entry is [string, string] => IDS.test(entry[0]) && typeof entry[1] === 'string',
      )
      // A message's own id and that of its conversation aren't the same thing; only its own is described by it.
      const own = ids.find(([key]) => /^id$/i.test(key)) ?? (ids.length === 1 ? ids[0] : undefined)
      if (own) {
        // A conversation is known by its first mail.
        const mails: unknown = value['messages']
        const first: unknown = Array.isArray(mails) ? mails[0] : null
        const item = describe(value) ?? (isObject(first) ? describe(first) : null)
        if (item) found(own[1], item)
      }
    }
    for (const inner of Object.values(value)) walk(inner, found, depth + 1)
  }

  return {
    read({ runId, serverId }, result) {
      if (!isObject(result)) return
      const texts = Array.isArray(result['content'])
        ? result['content'].flatMap((part) =>
            isObject(part) && part['type'] === 'text' && typeof part['text'] === 'string'
              ? [part['text']]
              : [],
          )
        : []
      // Only an answer that is data as a whole: a mail's own text could otherwise name other mails.
      const data = [result['structuredContent'], ...texts.map(parsed)]
      const items = runs.get(runId) ?? new Map<string, NamedThing | null>()
      runs.set(runId, items)
      for (const one of data)
        walk(one, (id, item) => note(items, JSON.stringify([serverId, id]), item))
    },
    wordsOf({ runId, serverId }, args) {
      const items = runs.get(runId)
      const things = thingsOf(args)
      const names = (things?.ids ?? []).flatMap((id) => {
        const item = items?.get(JSON.stringify([serverId, id]))
        return (item && ready(item)) ?? []
      })
      // One that isn't known, and the ids themselves are shown: a name fewer would look like a thing fewer.
      return things && names.length === things.ids.length
        ? { names, args: argumentsOf(args, things.key) }
        : { names: [], args: argumentsOf(args) }
    },
    forget: (runId) => void runs.delete(runId),
  }
}

function parsed(text: string): unknown {
  if (!/^\s*[[{]/.test(text)) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
