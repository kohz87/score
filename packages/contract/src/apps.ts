import { z } from 'zod'
import { BoardAuthorSchema } from './boards.ts'
import { ModelChoiceSchema } from './model-providers.ts'
import { ScoreScheduleSchema, TimeZoneSchema } from './repeating.ts'
import { seenLine } from './texts.ts'
import { AgentIdSchema } from './types.ts'
import { WorkFolderSchema } from './work-folder.ts'

// Contract section 29 (RT.U3): apps. An app is an HTML page of an agent's with a name, versions that never change, data that
// is renewed beside them, and a limit for asking a model. Its scripts run in a closed frame; the messages below are the only
// way in or out.

export const APP_NAME_MAX = 80
export const APP_HTML_MAX_BYTES = 2 * 1024 * 1024
export const APP_DATA_MAX_BYTES = 1024 * 1024
export const APP_STATE_MAX_BYTES = 64 * 1024
export const APP_PROMPT_MAX = 16_000
export const APP_VERSIONS_MAX = 50
/** Different scripts in one page: each has its hash in a header, and what is over this would not get through every proxy. */
export const APP_SCRIPTS_MAX = 100
export const APP_PONG_WITHIN_MS = 5_000
/** Opening an app renews its data at most this often. */
export const APP_REFRESH_EVERY_MS = 15 * 60_000
export const APP_TOKENS_PER_DAY = 100_000
/** How deep lists and objects may lie in each other. SQLite reads no JSON deeper than 1,000. */
export const APP_JSON_DEPTH_MAX = 100

export type AppJson = null | boolean | number | string | AppJson[] | { [key: string]: AppJson }

const isDeeper = (value: unknown, than: number): boolean =>
  typeof value === 'object' &&
  value !== null &&
  (than === 0 || Object.values(value).some((one) => isDeeper(one, than - 1)))

/** Whatever comes in, what goes on is plain JSON: an app can send anything that a message can hold, also a loop. */
const json = (maxBytes: number) =>
  z.unknown().transform((value, context): AppJson => {
    const refuse = (message: string) => {
      context.addIssue({ code: 'custom', message })
      return z.NEVER
    }
    let text: string | undefined
    try {
      text = JSON.stringify(value)
    } catch {
      // A loop, a bigint, or too deep to read.
    }
    if (text === undefined) return refuse('This isn’t JSON.')
    if (text.length > maxBytes || new TextEncoder().encode(text).length > maxBytes)
      return refuse(`This is more than ${maxBytes / 1024} KB of JSON.`)
    const read = JSON.parse(text) as AppJson
    return isDeeper(read, APP_JSON_DEPTH_MAX) ? refuse('This JSON is nested too deeply.') : read
  })
export const AppDataValueSchema = json(APP_DATA_MAX_BYTES)
export const AppStateValueSchema = json(APP_STATE_MAX_BYTES)

export const AppIdSchema = z.string().min(1).max(100)
/** An agent can have chosen it: nothing in it is hidden or turns the letters around. */
export const AppNameSchema = z
  .string()
  .overwrite(seenLine)
  .min(1, 'Give the app a name.')
  .max(APP_NAME_MAX)
export const AppVersionNumberSchema = z.int().positive()

/** What an app was made from: a file of the message, or a page typed into it as a code block, by its number. */
export const AppFileSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('workspace'),
    agentId: AgentIdSchema,
    path: z.string().min(1).max(4096),
    /** Not in the agent's own folder but in this one, where it worked. */
    folder: WorkFolderSchema.optional(),
  }),
  z.strictObject({ kind: z.literal('document'), mediaId: z.string().min(1).max(64) }),
  z.strictObject({
    kind: z.literal('typed'),
    messageId: z.string().min(1).max(200),
    block: z.int().positive(),
  }),
])
export type AppFile = z.infer<typeof AppFileSchema>

/** What renews the data: nothing, a person who opens the app, a repeating job, or a recipe's schedule (by its recipe). */
export const AppRefreshSchema = z.union([
  z.enum(['never', 'on_open']),
  z.strictObject({ job: z.string().min(1) }),
  z.strictObject({ recipeSchedule: z.string().min(1) }),
])
export type AppRefresh = z.infer<typeof AppRefreshSchema>

export const AppSummarySchema = z.object({
  id: AppIdSchema,
  name: z.string().min(1).max(APP_NAME_MAX),
  /** Null once the chat is gone. `file` says whether a file in the panel already has an app. */
  from: z
    .object({ roomId: z.string().min(1), title: z.string(), file: AppFileSchema.nullable() })
    .nullable(),
  /** The agent that is asked to change it; null when nobody is known. */
  madeBy: z.object({ id: AgentIdSchema, name: z.string().min(1) }).nullable(),
  version: AppVersionNumberSchema,
  /** A version of an agent's that nobody has accepted or declined yet. */
  waiting: AppVersionNumberSchema.nullable(),
  refresh: AppRefreshSchema,
  asksModel: z.boolean(),
  updatedAt: z.iso.datetime(),
})
export type AppSummary = z.infer<typeof AppSummarySchema>
export const AppVersionStateSchema = z.enum(['waiting', 'accepted', 'declined'])
export const AppVersionSchema = z.object({
  n: AppVersionNumberSchema,
  by: BoardAuthorSchema,
  at: z.iso.datetime(),
  note: z.string(),
  state: AppVersionStateSchema,
})
export type AppVersion = z.infer<typeof AppVersionSchema>

export const AppLimitsSchema = z.strictObject({
  tokensPerDay: z.int().min(1).max(100_000_000),
  /** US dollars; null: only the tokens count. */
  moneyPerDay: z.number().positive().max(10_000).nullable(),
})
export type AppLimits = z.infer<typeof AppLimitsSchema>

/**
 * Whether an app's scripts run in the browser that asks: from the first version of Chromium in which the test of the walls has
 * passed, `needs`, on. Elsewhere the app is a still page. `other`: no Chrome or Edge, or a browser that doesn't say what it
 * is, as every browser over plain http from another computer.
 */
export const AppScriptsSchema = z.discriminatedUnion('run', [
  z.object({ run: z.literal(true) }),
  z.object({
    run: z.literal(false),
    reason: z.enum(['other', 'older']),
    needs: z.int().positive(),
  }),
])
export type AppScripts = z.infer<typeof AppScriptsSchema>

export const AppListSchema = z.object({
  apps: z.array(AppSummarySchema),
  /** Whether the small pictures can run. */
  scripts: AppScriptsSchema,
})
export type AppList = z.infer<typeof AppListSchema>

export const AppDetailSchema = z.object({
  ...AppSummarySchema.shape,
  /** The newest first. */
  versions: z.array(AppVersionSchema).min(1).max(APP_VERSIONS_MAX),
  /** The model it asks; null: none is chosen. */
  model: ModelChoiceSchema.nullable(),
  limits: AppLimitsSchema,
  today: z.object({
    /** What counts against the limit: a call of unknown use counts as much as it could have used. */
    tokens: z.int().nonnegative(),
    /** US dollars; null when the price of a call isn't known. Never 0 for that. */
    cost: z.number().nonnegative().nullable(),
    calls: z.int().nonnegative(),
    /** Calls whose use isn't known. */
    unknown: z.int().nonnegative(),
  }),
  /** Sentences: what of the running version's page won't work. */
  problems: z.array(z.string().min(1)),
  dataAt: z.iso.datetime().nullable(),
  /** A sentence, when the last refresh failed. */
  refreshProblem: z.string().min(1).nullable(),
  /** Everyone is paused, and this app would ask a model or be renewed: neither happens until everyone is resumed. */
  paused: z.boolean(),
  scripts: AppScriptsSchema,
})
export type AppDetail = z.infer<typeof AppDetailSchema>

const from = {
  roomId: z.string().min(1).max(200),
  messageId: z.string().min(1).max(200),
  file: AppFileSchema,
  /** Of a workspace file, as the person saw it: another one by now is refused. An upload or a typed page never changes. */
  etag: z.string().min(1).max(200).nullable(),
}
const isOfMessage = ({ messageId, file }: { messageId: string; file: AppFile }) =>
  file.kind !== 'typed' || file.messageId === messageId
const OF_MESSAGE = { path: ['file', 'messageId'], message: 'This page is of another message.' }
/** `POST /api/apps/check`: what saving would say, with nothing stored. */
export const AppCheckRequestSchema = z.strictObject(from).refine(isOfMessage, OF_MESSAGE)
export type AppCheckRequest = z.infer<typeof AppCheckRequestSchema>
export const AppCheckSchema = z.object({
  /** The name it would get. */
  name: z.string().min(1).max(APP_NAME_MAX),
  /** Sentences: what of the page won't work. */
  problems: z.array(z.string().min(1)),
})
export type AppCheck = z.infer<typeof AppCheckSchema>
/** `POST /api/apps`. No request holds the page itself or an author. */
export const AppCreateRequestSchema = z
  .strictObject({ ...from, name: AppNameSchema.optional() })
  .refine(isOfMessage, OF_MESSAGE)
export type AppCreateRequest = z.infer<typeof AppCreateRequestSchema>
/** `POST /api/apps/:id/versions`. */
export const AppVersionRequestSchema = z.strictObject(from).refine(isOfMessage, OF_MESSAGE)
export type AppVersionRequest = z.infer<typeof AppVersionRequestSchema>
export const AppVersionSavedSchema = z.object({
  app: AppDetailSchema,
  /** False: the file is the running version already, and no version was made. */
  changed: z.boolean(),
})
export type AppVersionSaved = z.infer<typeof AppVersionSavedSchema>

/** `PATCH /api/apps/:id`. For a schedule the server makes the job itself, so a request never names one. */
export const AppPatchSchema = z
  .strictObject({
    name: AppNameSchema,
    refresh: z.union([
      z.enum(['never', 'on_open']),
      z.strictObject({ schedule: ScoreScheduleSchema, timezone: TimeZoneSchema }),
      z.strictObject({ recipeSchedule: z.string().min(1) }),
    ]),
    asksModel: z.boolean(),
    model: ModelChoiceSchema.nullable(),
    limits: AppLimitsSchema,
  })
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, 'Say what to change.')
export type AppPatch = z.infer<typeof AppPatchSchema>

/** `GET /api/apps/:id/data`: what the frame is given. `at` is null while there is no data. */
export const AppDataSchema = z.object({
  data: AppDataValueSchema,
  at: z.iso.datetime().nullable(),
  state: AppStateValueSchema,
})
export type AppData = z.infer<typeof AppDataSchema>
/** `PUT /api/apps/:id/state`. */
export const AppStateRequestSchema = z.strictObject({ state: AppStateValueSchema })
export type AppStateRequest = z.infer<typeof AppStateRequestSchema>

/** `POST /api/apps/:id/refresh`: a person opened the app, or pressed the button. */
export const AppRefreshRequestSchema = z.strictObject({ why: z.enum(['opened', 'asked']) })
export type AppRefreshRequest = z.infer<typeof AppRefreshRequestSchema>
export const AppRefreshResponseSchema = z.discriminatedUnion('started', [
  z.object({ started: z.literal(true) }),
  z.object({ started: z.literal(false), reason: z.string().min(1) }),
])
export type AppRefreshResponse = z.infer<typeof AppRefreshResponseSchema>

const prompt = z.string().max(APP_PROMPT_MAX).regex(/\S/)
/** `POST /api/apps/:id/ask`. `version`: the one whose page asks. Only the one that runs gets an answer. */
export const AppAskRequestSchema = z.strictObject({ version: AppVersionNumberSchema, prompt })
export type AppAskRequest = z.infer<typeof AppAskRequestSchema>
export const AppAskResponseSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('answered'), text: z.string() }),
  z.object({ status: z.literal('refused'), reason: z.string().min(1) }),
])
export type AppAskResponse = z.infer<typeof AppAskResponseSchema>

/** The app's own, to tell its questions apart. */
const questionId = z.string().min(1).max(100)
/** Of a ping: only its own pong answers it. */
const pingNumber = z.int().positive()
/** All that an app can say. */
export const AppMessageInSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('ready') }),
  z.strictObject({ type: z.literal('save'), state: AppStateValueSchema }),
  z.strictObject({ type: z.literal('ask'), id: questionId, prompt }),
  /** Said by a small script of Score's own in the app's page, not by the app's. */
  z.strictObject({ type: z.literal('pong'), n: pingNumber }),
])
export type AppMessageIn = z.infer<typeof AppMessageInSchema>
/** All that an app is told. */
export const AppMessageOutSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('data'),
    data: AppDataValueSchema,
    at: z.iso.datetime().nullable(),
  }),
  z.strictObject({ type: z.literal('state'), state: AppStateValueSchema }),
  z.strictObject({ type: z.literal('answer'), id: questionId, text: z.string() }),
  z.strictObject({ type: z.literal('refused'), id: questionId, reason: z.string().min(1) }),
  /** Does the page still run? No `pong` within `APP_PONG_WITHIN_MS`: it has stopped answering. */
  z.strictObject({ type: z.literal('ping'), n: pingNumber }),
])
export type AppMessageOut = z.infer<typeof AppMessageOutSchema>

/** `app.upserted`: an app was made, changed, deleted or brought back. */
export const AppUpsertedSchema = z.object({ ...AppSummarySchema.shape, deleted: z.boolean() })
export type AppUpserted = z.infer<typeof AppUpsertedSchema>
/** `app.data.changed`: the data itself is fetched. */
export const AppDataChangedSchema = z.object({ id: AppIdSchema, at: z.iso.datetime() })
export type AppDataChanged = z.infer<typeof AppDataChangedSchema>
