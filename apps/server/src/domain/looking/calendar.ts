import type { BriefHour } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { redact } from '../../redact.ts'
import type { ToolFacts } from '../../runtimes/score/tool-specs.ts'
import { GOOGLE_CONNECTORS } from '../connector-sign-in/google.ts'
import { listMcpServerRows } from '../mcp-servers/store.ts'
import { addDays, dayKey, startOfDay } from '../reports-time.ts'
import { clockOf } from './facts.ts'
import { isOwnLink } from './links.ts'
import { jsonIn } from './pieces.ts'

// Today's meetings, without a model (RT.U5-1, step C). Score makes the one call itself, through the gate as every call. Google
// can change its tool any day, so what isn't understood is said and never guessed.

const TOOL = 'list_events'

/** The calendar that is connected; null: none is. */
export function calendarOf(sqlite: DatabaseSync): { id: string; label: string } | null {
  const host = new URL(GOOGLE_CONNECTORS.calendar.url).host
  return (
    listMcpServerRows(sqlite).find(({ url }) => URL.canParse(url) && new URL(url).host === host) ??
    null
  )
}

const SchemaOfInput = z.object({
  properties: z.record(z.string(), z.unknown()).default({}),
  required: z.array(z.string()).default([]),
})
/** Null: the tool wants something that Score can't know. */
function argsFor(schema: unknown, from: string, to: string, timezone: string): object | null {
  const { data } = SchemaOfInput.safeParse(schema)
  if (!data) return null
  const args: Record<string, unknown> = {}
  const set = (pattern: RegExp, value: unknown) => {
    const name = Object.keys(data.properties).find((key) => pattern.test(key.replaceAll('_', '')))
    if (name !== undefined) args[name] = value
  }
  set(/^(timemin|starttime|start|from)$/i, from)
  set(/^(timemax|endtime|end|to|until)$/i, to)
  set(/^timezone$/i, timezone)
  set(/^singleevents$/i, true)
  if (data.required.some((name) => /^calendar_?id$/i.test(name))) set(/^calendarid$/i, 'primary')
  return data.required.every((name) => name in args) ? args : null
}

/** The call for `day`, of the tools this turn may use. */
export function calendarCall(facts: ToolFacts, serverId: string, day: string, timezone: string) {
  const tool = facts.mcp.find((one) => one.serverId === serverId && one.name === TOOL)
  const [from, to] = [day, addDays(day, 1)].map((key) =>
    new Date(startOfDay(key, timezone)).toISOString(),
  ) as [string, string]
  const args = tool && argsFor(tool.parameters, from, to, timezone)
  return tool && args ? { tool, args } : null
}

const TimeSchema = z.union([
  z.string(),
  z.object({ dateTime: z.string().nullish(), date: z.string().nullish() }),
])
const EventSchema = z.object({
  summary: z.string().nullish(),
  title: z.string().nullish(),
  status: z.string().nullish(),
  start: TimeSchema,
  end: TimeSchema.nullish(),
  htmlLink: z.string().nullish(),
})
const EventsSchema = z.union([
  z.array(z.unknown()),
  z.object({ events: z.array(z.unknown()) }).transform(({ events }) => events),
  z.object({ items: z.array(z.unknown()) }).transform(({ items }) => items),
])
/** A day, or a moment. */
function timeOf(value: z.infer<typeof TimeSchema> | null | undefined): string | number | null {
  const text = typeof value === 'string' ? value : (value?.dateTime ?? value?.date)
  if (!text) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text
  // Without a zone nobody can say when it is.
  return /T.*(Z|[+-]\d{2}:?\d{2})$/i.test(text) && !Number.isNaN(Date.parse(text))
    ? Date.parse(text)
    : null
}

/** What the answer has for that day. Null: it can't be read. */
export function meetingsIn(text: string, day: string, timezone: string): BriefHour[] | null {
  const { data: listed } = EventsSchema.safeParse(jsonIn(text))
  if (!listed) return null
  const [from, to] = [startOfDay(day, timezone), startOfDay(addDays(day, 1), timezone)]
  const found: BriefHour[] = []
  for (const one of listed) {
    const { data: event } = EventSchema.safeParse(one)
    const start = timeOf(event?.start)
    if (!event || start === null) return null
    if (event.status === 'cancelled') continue
    const end = timeOf(event.end)
    const whole = typeof start === 'string'
    const today = whole
      ? start <= day && (typeof end === 'string' ? day < end : start === day)
      : start < to && (typeof end === 'number' ? end > from : start >= from)
    if (!today) continue
    const link = event.htmlLink && isOwnLink(GOOGLE_CONNECTORS.calendar.url, event.htmlLink) ? event.htmlLink : null // prettier-ignore
    const title = (event.summary ?? event.title ?? '').replace(/[\s\p{C}]+/gu, ' ').trim()
    found.push({
      time: !whole && dayKey(start, timezone) === day ? clockOf(start, timezone) : null,
      text: redact(title).slice(0, 200).toWellFormed() || 'A meeting without a title',
      minutes: !whole && typeof end === 'number' && end >= start ? Math.round((end - start) / 60_000) : null, // prettier-ignore
      ...{ link, meeting: true },
    })
  }
  return found
}
