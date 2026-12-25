import { z } from 'zod'
import { AgentIdSchema } from './types.ts'

// Home: looking around, its suggestions and the morning brief (RT.U5-1, step C; contract section 31).

export const LOOK_EVERY_HOURS = [1, 3, 6] as const
export const LOOK_USD_PER_DAY = [0.25, 0.5, 1, 2] as const
export const LOOK_DEFAULTS = { everyHours: 1, from: '08:00', to: '20:00', usdPerDay: 0.5 } as const
export const BRIEF_DEFAULTS = { at: '08:00', days: 'every' } as const
/** So many at once. */
export const SUGGESTIONS_MOST = 5
export const SUGGESTION_DAYS = 3
/** Later than this a brief is no morning brief: it is left out. */
export const BRIEF_UNTIL = '12:00'

const TimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
const timeZoneKnown = (zone: string): boolean => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone })
    return true
  } catch {
    return false
  }
}
const TimeZoneSchema = z.string().min(1).max(64).refine(timeZoneKnown, 'Not a time zone')

/** `lists`: tasks, rooms, boards and apps. `files`: of the agent's folder. `mcp:<id>`: a connector. */
export const LookSourceSchema = z.union([
  z.enum(['lists', 'notes', 'files']),
  z.templateLiteral(['mcp:', z.string().min(1).max(200)]),
])
export type LookSource = z.infer<typeof LookSourceSchema>
export const LookModelSchema = z.strictObject({
  providerId: z.string().min(1).max(200),
  model: z.string().min(1).max(300),
})
export type LookModel = z.infer<typeof LookModelSchema>

export const LookingSettingsSchema = z
  .strictObject({
    on: z.boolean(),
    everyHours: z.literal(LOOK_EVERY_HOURS),
    /** In `timezone`, both included. */
    from: TimeSchema,
    to: TimeSchema,
    timezone: TimeZoneSchema,
    usdPerDay: z.number().min(0.01).max(100),
    /** Null only while it is off. */
    model: LookModelSchema.nullable(),
    sources: z.array(LookSourceSchema).max(50),
  })
  .refine(({ from, to }) => from < to, 'It has to end later than it begins')
  .refine(({ on, model }) => !on || model !== null, 'Choose a model first')
  .refine(({ on, sources }) => !on || sources.length > 0, 'Choose what it looks at first')
export type LookingSettings = z.infer<typeof LookingSettingsSchema>

export const BriefSettingsSchema = z.strictObject({
  on: z.boolean(),
  at: TimeSchema.refine((at) => at < BRIEF_UNTIL, 'A morning brief comes before 12:00'),
  days: z.enum(['every', 'weekdays']),
  timezone: TimeZoneSchema,
  /** Also as a message in Telegram. Only when a person is linked there. */
  telegram: z.boolean(),
})
export type BriefSettings = z.infer<typeof BriefSettingsSchema>

/** What is named is set as a whole. `agentId`: whom the person saw on the page. */
export const PutHomeLookingRequestSchema = z.strictObject({
  agentId: AgentIdSchema,
  look: LookingSettingsSchema.optional(),
  brief: BriefSettingsSchema.optional(),
})
export type PutHomeLookingRequest = z.infer<typeof PutHomeLookingRequestSchema>

/** What a suggestion would do, with the whole text it would use. Nothing else can be suggested. */
export const SuggestedActionSchema = z.discriminatedUnion('do', [
  z.strictObject({
    do: z.literal('give'),
    agentId: AgentIdSchema,
    title: z.string(),
    text: z.string(),
  }),
  z.strictObject({ do: z.literal('task'), title: z.string(), text: z.string() }),
  z.strictObject({ do: z.literal('note'), path: z.string(), text: z.string() }),
  /** A message of the person in this chat. */
  z.strictObject({
    do: z.literal('answer'),
    roomId: z.string(),
    roomName: z.string(),
    text: z.string(),
  }),
])
export type SuggestedAction = z.infer<typeof SuggestedActionSchema>

/** Where it was read. `link`: a page of Score (`/b/…`), or an https address that stood in the connector's own answer. */
export const SuggestionSourceSchema = z.object({
  kind: z.enum(['task', 'note', 'file', 'room', 'board', 'app', 'connector']),
  label: z.string(),
  link: z.string().nullable(),
})
export type SuggestionSource = z.infer<typeof SuggestionSourceSchema>

export const SuggestionSchema = z.object({
  id: z.string(),
  title: z.string(),
  why: z.string(),
  source: SuggestionSourceSchema,
  at: z.iso.datetime(),
  /** Null: there is only something to read. */
  action: SuggestedActionSchema.nullable(),
  /** Words from outside were read before it was written: its whole text is shown before it is done. */
  outside: z.boolean(),
  /** Of the action, whole: what a press says it was shown. Null without an action. */
  digest: z.string().nullable(),
})
export type Suggestion = z.infer<typeof SuggestionSchema>

export const PressSuggestionRequestSchema = z.discriminatedUnion('do', [
  /** `seen`: the digest of the text that was shown whole. */
  z.strictObject({ do: z.literal('go'), seen: z.string().max(64).optional() }),
  z.strictObject({ do: z.literal('not_now') }),
])
export type PressSuggestionRequest = z.infer<typeof PressSuggestionRequestSchema>
/** Where what was done stands now. */
export const PressSuggestionResponseSchema = z.object({
  id: z.string(),
  link: z.string().nullable(),
})
export type PressSuggestionResponse = z.infer<typeof PressSuggestionResponseSchema>

export const BriefLineSchema = z.object({
  id: z.string(),
  text: z.string(),
  link: z.string().nullable(),
  agentId: AgentIdSchema.nullable(),
  /** Of what waits: it waits no longer. */
  over: z.boolean().default(false),
  /** Of what waits or went wrong: so many that read the same stand in this line. */
  count: z.int().positive().default(1),
})
export type BriefLine = z.infer<typeof BriefLineSchema>
export const BriefHourSchema = z.object({
  /** `HH:MM` where the person is; null: the whole day. */
  time: z.string().nullable(),
  text: z.string(),
  link: z.string().nullable(),
  /** Minutes, when known. */
  minutes: z.int().nullable(),
  meeting: z.boolean(),
})
export type BriefHour = z.infer<typeof BriefHourSchema>

export const BriefPartSchema = z.enum(['waits', 'failed', 'done', 'today'])
export type BriefPart = z.infer<typeof BriefPartSchema>

/** Made of what Score knows, without a model. `more`: how many things of each list aren't here. */
export const BriefSchema = z.object({
  day: z.iso.date(),
  at: z.iso.datetime(),
  timezone: z.string(),
  /** At most two sentences of a model, without a number and without a word that there is nothing; null: none. */
  opening: z.string().nullable(),
  /** What is done and what failed counts from here: the last brief, or a day before the first. */
  since: z.iso.datetime(),
  waits: z.array(BriefLineSchema),
  failed: z.array(BriefLineSchema),
  done: z.array(BriefLineSchema),
  today: z.array(BriefHourSchema),
  more: z.object({ waits: z.int(), failed: z.int(), done: z.int(), today: z.int() }),
  /** One sentence for each source that couldn't be read. */
  missing: z.array(z.string()),
  /** The lists that aren't known whole: of them nobody may say that there is nothing. */
  unread: z.array(BriefPartSchema).default([]),
})
export type Brief = z.infer<typeof BriefSchema>

const NOTHING: Readonly<Record<BriefPart, string>> = {
  ...{ waits: 'waits for you', failed: 'went wrong', done: 'new is done', today: 'is due today' },
}
/** What may be said when the lists are empty: only of those that were read. Null: of none. */
export function nothingWords(unread: readonly BriefPart[]): string | null {
  const known = BriefPartSchema.options.filter((part) => !unread.includes(part)) // prettier-ignore
  const [first, ...rest] = known.map((part) => `nothing ${NOTHING[part]}`)
  if (first === undefined) return null
  const last = rest.pop()
  const said = [first, ...rest].join(', ')
  return `N${said.slice(1)}${last ? `${rest.length ? ',' : ''} and ${last}` : ''}.`
}

export const HomeLookingSchema = z.object({
  agentId: AgentIdSchema,
  look: LookingSettingsSchema,
  brief: BriefSettingsSchema,
  /** Of today in `look.timezone`, with what running calls may cost at most. */
  usedToday: z.number().nonnegative(),
  /** When it last looked around, to the end; null: never. */
  lookedAt: z.iso.datetime().nullable(),
  running: z.boolean(),
  /** Why it doesn't look around now though it is on, as a sentence. */
  problem: z.string().nullable(),
  /** The limit is why. It goes on tomorrow. */
  limitReached: z.boolean(),
  telegramLinked: z.boolean(),
  /** Today's, when it was made. */
  today: BriefSchema.nullable(),
  suggestions: z.array(SuggestionSchema),
})
export type HomeLooking = z.infer<typeof HomeLookingSchema>
export const HomeLookingResponseSchema = z.object({
  asOfSeq: z.int().nonnegative(),
  main: HomeLookingSchema.nullable(),
})
export type HomeLookingResponse = z.infer<typeof HomeLookingResponseSchema>

/** What can be chosen. `models`: only those with a known price; the main agent's own connection first, the cheapest first. */
export const HomeLookingChoicesSchema = z.object({
  models: z.array(LookModelSchema.extend({ connection: z.string(), own: z.boolean() })),
  /** The cheapest of the main agent's own connection; null: no price of any of them is known. */
  cheapest: LookModelSchema.nullable(),
  sources: z.array(z.object({ id: LookSourceSchema, label: z.string() })),
})
export type HomeLookingChoices = z.infer<typeof HomeLookingChoicesSchema>
