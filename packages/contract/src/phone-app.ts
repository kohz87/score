import { z } from 'zod'
import { AgentStyleSchema, AgentIdSchema } from './types.ts'
import { AgentStatusSchema } from './agent-status.ts'
import { AgentQuestionAnswerSchema } from './questions.ts'
import { PhoneSettingsSchema } from './devices.ts'
import { APP_DRAWN_FIELD } from './phone-drawn.ts'
import { AppNewestSchema, AppSharedSchema, AppSharedWordsSchema } from './phone-shared.ts'
import { APP_TASK_FACTS, AppStartCardSchema, AppTaskNeedSchema, AppWaitingTaskSchema, PhoneDigestSchema, PhoneSignatureSchema } from './phone-tasks.ts' // prettier-ignore
import { TaskGaveOutSchema } from './task-needs.ts'
import { TaskStartSchema, TaskWhenSchema } from './task-start.ts'

// The API of the app (decision 232, docs/APP-API.md). Small and its own, so that Score's pages can change without breaking a
// phone. Every shape here is a promise to installed apps: add fields, never take one away or change what it means.

export const APP_API = 1
/** The build number of the app goes into `x-score-app`; one below this is told to update. */
export const OLDEST_APP = 1
export const APP_ROOT = '/app/v1'
export const APP_TOO_OLD = 'This app is too old for your Score. Update the app, then try again.'

const at = z.iso.datetime()
const id = z.string().min(1).max(256)
/** Made by the phone, once for each thing it sends. The same key again does nothing and answers the same. */
export const SendKeySchema = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/)

export const AppHelloSchema = z.object({
  api: z.literal(APP_API),
  oldestApp: z.int(),
  /** Set when the app has to be updated; then nothing else answers. */
  update: z.string().nullable(),
  score: z.string(),
  phone: z.object({ id: z.uuid(), name: z.string(), approves: z.boolean() }),
  /** Where the stream stands now, and which history that number belongs to. */
  seq: z.int().nonnegative(),
  epoch: z.string(),
  /** The app that Score has ready for this phone; null: none. An older Score doesn't send it, and takes nothing `shared` either. */
  newest: AppNewestSchema.nullable().optional(),
})
export type AppHello = z.infer<typeof AppHelloSchema>

export const AppAgentSchema = z.object({
  id: AgentIdSchema,
  name: z.string(),
  role: z.string(),
  ...AgentStyleSchema.shape,
  state: AgentStatusSchema,
  doing: z.string().nullable(),
  /** Why it can't be given a task now, in a sentence; null: it can. An older Score doesn't send it. */
  noTasks: z.string().nullable().optional(),
})
export type AppAgent = z.infer<typeof AppAgentSchema>
export const AppAgentsSchema = z.object({ items: z.array(AppAgentSchema) })

export const AppHomeSchema = z.object({
  asOfSeq: z.int().nonnegative(),
  /** The chat of Home; null: the person has chosen no main agent. */
  main: z.object({ agentId: AgentIdSchema, chatId: id, topicId: id }).nullable(),
  waiting: z.int().nonnegative(),
  working: z.int().nonnegative(),
  /** Tasks that were finished within the last day, newest first, at most three. An older Score doesn't send them. */
  results: z
    .array(
      z.object({ taskId: id, title: z.string(), agentId: AgentIdSchema.nullable(), doneAt: at }),
    )
    .max(3)
    .optional(),
  /** The live screen with the newest step, and how many others are live. An older Score doesn't send it. */
  screen: z
    .object({ agentId: AgentIdSchema, what: z.string().nullable(), more: z.int().nonnegative() })
    .nullable()
    .optional(),
})
export type AppHome = z.infer<typeof AppHomeSchema>

export const AppChatSchema = z.object({
  id,
  kind: z.enum(['agent', 'room', 'team']),
  name: z.string(),
  agentId: AgentIdSchema.nullable(),
  members: z.array(AgentIdSchema),
  unread: z.int().nonnegative(),
  working: z.array(AgentIdSchema),
  archived: z.boolean(),
  /** The last words in it, as one line; null: nothing was said yet. `agentId` null: the person. An older Score doesn't send it.
   *  `fromOthers`: some of the words are somebody else's, and the app says so. */
  last: z
    .object({
      at,
      agentId: AgentIdSchema.nullable(),
      text: z.string().max(200),
      fromOthers: z.boolean().optional(),
    })
    .nullable()
    .optional(),
})
export type AppChat = z.infer<typeof AppChatSchema>
export const AppChatsSchema = z.object({
  asOfSeq: z.int().nonnegative(),
  items: z.array(AppChatSchema),
})

export const AppPartSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), text: z.string(), fromOthers: z.boolean(), ...APP_DRAWN_FIELD }), // prettier-ignore
  /** All tool calls and thoughts of the reply in one line. */
  z.object({ kind: z.literal('steps'), count: z.int().positive(), names: z.array(z.string()) }),
  /** `n`: its place, for `GET …/files/:n`. */
  z.object({
    ...{ kind: z.literal('file'), n: z.int().nonnegative(), name: z.string() },
    ...{ image: z.boolean(), size: z.int().nonnegative().nullable() },
  }),
  /** It waits, or waited, for the person: see `GET /waiting`. */
  z.object({ kind: z.literal('approval'), id }),
  /**
   * Something that only Score's pages show. `add`: it says that this agent isn't in the room; while it is `open` the person can
   * add it with `POST …/add` (decision 233).
   */
  z.object({
    ...{ kind: z.literal('other'), text: z.string() },
    add: z.object({ agentId: AgentIdSchema, state: z.enum(['open', 'added']) }).optional(),
  }),
])
export type AppPart = z.infer<typeof AppPartSchema>
export const AppMessageSchema = z.object({
  id,
  chatId: id,
  topicId: id.nullable(),
  /** Null: the person. */
  agentId: AgentIdSchema.nullable(),
  at,
  /** Still being written. */
  writing: z.boolean(),
  parts: z.array(AppPartSchema),
  /** While it is written: this agent works on its screen for it, which can be watched. */
  screen: AgentIdSchema.optional(),
})
export type AppMessage = z.infer<typeof AppMessageSchema>
/** Newest first. */
export const AppMessagesSchema = z.object({
  asOfSeq: z.int().nonnegative(),
  items: z.array(AppMessageSchema),
  before: z.string().nullable(),
})
export type AppMessages = z.infer<typeof AppMessagesSchema>
export const AppMessagesQuerySchema = z
  .object({
    before: z.string().min(1).max(2048).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(30),
    topic: z.string().min(1).max(64).optional(),
  })
  .strict()

export const AppSendRequestSchema = z
  .object({
    key: SendKeySchema,
    text: z
      .string()
      .min(1)
      .max(16384)
      .refine((text) => new TextEncoder().encode(text).length <= 16384),
    /** Ids from `POST /files`, of this phone only. */
    files: z.array(z.uuid()).max(10).default([]),
    topicId: z.string().min(1).max(64).optional(),
    /** Written on Home, to the main agent. */
    home: z.literal(true).optional(),
    /** Something of another app comes with it: its words, its files or both. The agents get it as words of others. */
    shared: AppSharedSchema.optional(),
  })
  .strict()
export type AppSendRequest = z.infer<typeof AppSendRequestSchema>
export const AppSentSchema = z.object({
  id,
  /** It was there already: this key was sent before. */
  again: z.boolean(),
  /** Of a new task: it is there, and couldn't be started. */
  notStarted: z.literal(true).optional(),
})
export type AppSent = z.infer<typeof AppSentSchema>
export const AppReadRequestSchema = z.object({ messageId: id }).strict()
export const AppAddRequestSchema = z.object({ agentId: AgentIdSchema }).strict()

/** The calls of a connector's card, each to be drawn whole (decision 228). Every word of it can be somebody else's. */
export const AppCallsSchema = z.object({
  /** Whose question it is: Score's own, or the connector's server's. */
  asks: z.enum(['score', 'server']),
  server: z.string(),
  tool: z.string(),
  calls: z
    .array(
      z.object({
        n: z.int().positive(),
        /** It can be ticked; false: it was cut off meanwhile. */
        open: z.boolean(),
        /** What the person recognises each thing by: a mail's subject, its sender, its date. */
        names: z.array(
          z.object({ what: z.string(), who: z.string().nullable(), when: z.string().nullable() }),
        ),
        /** Every argument that `names` doesn't stand for. */
        args: z.array(z.object({ name: z.string(), value: z.string() })),
        /** The whole of what goes out. */
        shown: z.string(),
        /** What the server asks about it, word for word; null: nothing. */
        said: z.string().nullable(),
      }),
    )
    .min(1),
  /** Of a server's question: the one answer that a phone can give, a yes for this once. Null: Score asks, or it has none. */
  yes: z.object({ question: z.string(), answer: z.string(), sends: z.string() }).nullable(),
})
export type AppCalls = z.infer<typeof AppCallsSchema>

/** What a yes for the rest of the job covers, word for word: no more than Android's own question can repeat. */
export const AppJobWordsSchema = z.string().min(1).max(500)

/** Everything that is signed when the person approves. The app shows all of it, and signs exactly what it showed. */
export const AppApprovalSchema = z.object({
  kind: z.literal('approval'),
  id,
  at,
  until: at.nullable(),
  chatId: id.nullable(),
  agentId: AgentIdSchema,
  agentName: z.string(),
  title: z.string(),
  command: z.string(),
  /** Under it, in this order. */
  lines: z.array(z.string()),
  /** A card of a connector's calls: drawn in place of `command`, which is empty then, and ticked one by one. */
  list: AppCallsSchema.optional(),
  /** SHA-256 of the canonical bytes of the card (docs/APP-API.md). */
  digest: PhoneDigestSchema,
  /** Why Approve isn't offered on the phone; null: it is. "Refuse" always is. */
  onlyInScore: z.string().nullable(),
  /** Not there: only a yes for once is offered. Not in `digest`, which older apps make without it: that yes signs the words. */
  forJob: AppJobWordsSchema.optional(),
})
export type AppApproval = z.infer<typeof AppApprovalSchema>
export const AppQuestionSchema = z.object({
  kind: z.literal('question'),
  id,
  at,
  until: at.nullable(),
  chatId: id.nullable(),
  agentId: AgentIdSchema,
  question: z.string(),
  /** Empty: the person writes the answer. */
  options: z.array(z.string()),
  /** A list with ticks: several can be chosen. */
  many: z.boolean(),
})
export type AppQuestion = z.infer<typeof AppQuestionSchema>
/** It waits too, and can only be answered on Score's pages. */
export const AppOtherWaitingSchema = z.object({
  kind: z.literal('other'),
  id,
  chatId: id.nullable(),
  taskId: id.nullable(),
  text: z.string(),
  /** What to do and on which page. Not there: in the bell of Score's pages. */
  where: z.string().optional(),
  task: AppWaitingTaskSchema.optional(),
})
export const AppWaitingSchema = z.object({
  asOfSeq: z.int().nonnegative(),
  items: z.array(
    z.discriminatedUnion('kind', [AppApprovalSchema, AppQuestionSchema, AppOtherWaitingSchema]),
  ),
})
export type AppWaiting = z.infer<typeof AppWaitingSchema>

export const AppDecideRequestSchema = z.discriminatedUnion('choice', [
  z
    .object({
      choice: z.literal('approve'),
      digest: AppApprovalSchema.shape.digest,
      /** Of a card with a `list`, which takes no yes without it: the `n` of what may be done, from the smallest up. It is signed too. */
      ticked: z
        .array(z.int().positive())
        .min(1)
        .max(64)
        .refine((all) => all.every((n, at) => at === 0 || n > all[at - 1]!))
        .optional(),
      signature: PhoneSignatureSchema,
    })
    .strict(),
  /** For the rest of the job; `covers` is `forJob` as it stood on the phone. Signed otherwise, so neither yes counts as the other. */
  z.strictObject({ choice: z.literal('approve_job'), digest: PhoneDigestSchema, covers: AppJobWordsSchema, signature: PhoneSignatureSchema }), // prettier-ignore
  z.object({ choice: z.literal('refuse') }).strict(),
])
export type AppDecideRequest = z.infer<typeof AppDecideRequestSchema>
/** `sent`: Score has it and delivers it. */
export const AppDecidedSchema = z.object({ state: z.enum(['approved', 'refused', 'sent']) })
export const AppAnswerRequestSchema = z.object({ answer: AgentQuestionAnswerSchema }).strict()

export const AppTaskSchema = z.object({
  id,
  key: z.string(),
  title: z.string(),
  column: z.enum(['todo', 'doing', 'needs_you', 'done']),
  agentId: AgentIdSchema.nullable(),
  chatId: id.nullable(),
  /** One short line: "Starts after T-3", "Has a question". */
  note: z.string().nullable(),
  /** Of one that hasn't begun: what it waits for, a time too (decision 229). The app says it in the phone's own time. */
  start: TaskStartSchema.optional(),
  changedAt: at,
  // An older Score doesn't send these (decision 230).
  /** What it needs from the person; null: nothing. */
  need: AppTaskNeedSchema.nullable().optional(),
  /** What its card says beyond its place: why it waits, or what its agent asks or found out. */
  said: z.string().nullable().optional(),
  /** Its own turns are over and it waits for work it gave out: that work, and what holds each of it. */
  gaveOut: z.array(TaskGaveOutSchema).optional(),
  /** Done, and nobody has opened its result yet. */
  resultNew: z.boolean().optional(),
  /** Tasks with the same one were given out in one turn: one card, to be started together. */
  gift: z.string().optional(),
})
export type AppTask = z.infer<typeof AppTaskSchema>
export const AppTasksSchema = z.object({
  asOfSeq: z.int().nonnegative(),
  /** Newest change first; of Done the newest 50. */
  items: z.array(AppTaskSchema),
  /** Whether the person looks at results before they count as done, unless a task says it. An older Score doesn't send it. */
  check: z.boolean().optional(),
})
export type AppTasks = z.infer<typeof AppTasksSchema>
export const AppTaskDetailSchema = AppTaskSchema.extend({
  text: z.string(),
  /** Newest first. */
  history: z.array(z.object({ at, agentId: AgentIdSchema.nullable(), text: z.string() })),
  doneAt: at.nullable(),
  /** The message with the result; its files are read from there. */
  result: AppMessageSchema.nullable(),
  /** "Ask for a change" is possible now. */
  canChange: z.boolean(),
  /** With `need` “start” or “late”: all that its agent gets. Null: it waits for no Start, or only Score can show it. */
  starting: AppStartCardSchema.nullable().optional(),
  ...APP_TASK_FACTS,
})
export type AppTaskDetail = z.infer<typeof AppTaskDetailSchema>
const text = z
  .string()
  .trim()
  .min(1)
  .refine((value) => !value.includes('\0'))
export const AppNewTaskRequestSchema = z
  .object({
    key: SendKeySchema,
    title: text.max(1000),
    text: z
      .string()
      .max(16000)
      .refine((value) => !value.includes('\0'))
      .optional(),
    agentId: AgentIdSchema.max(64).optional(),
    /** `now`: it goes straight to work; `later`: the person starts it. */
    start: z.enum(['now', 'later']).optional(),
    /** The tasks it waits for. */
    after: z.array(id).max(20).optional(),
    /** In place of `start` and `after`, as on Score's page: now, at a time, after others, or when the person starts it. */
    when: TaskWhenSchema.optional(),
    /** The person looks at the result before it counts as done. Absent: what Settings says. */
    check: z.boolean().optional(),
    /** It isn't made after this moment, so that what waited on the phone never starts late (409 `too_late`). */
    notAfter: at.optional(),
    /** Words of another app. Such a task needs its agent, and starts only with the signed Start under all of its words. */
    shared: AppSharedWordsSchema.optional(),
  })
  .strict()
  .refine(
    ({ start, after, when }) =>
      when === undefined ? start !== undefined : start === undefined && after === undefined,
    'Say once when it starts.',
  )
  .refine(
    ({ shared, agentId, start, after, when }) =>
      shared === undefined ||
      (agentId !== undefined && (start === 'later' || when?.kind === 'myself') && !after?.length),
    'Words of another app start nothing.',
  )
export type AppNewTaskRequest = z.infer<typeof AppNewTaskRequestSchema>
export const AppChangeRequestSchema = z
  .object({
    text: text.max(2000),
    /** The task's `changedAt` as the phone showed it. Sent twice, the second one finds a changed task and does nothing. */
    seen: at,
  })
  .strict()

export const AppUploadSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  size: z.int().positive(),
  type: z.string(),
})
export type AppUpload = z.infer<typeof AppUploadSchema>
export const APP_FILE_MAX = 25 * 1024 * 1024

export const AppDeviceSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  linkedAt: at,
  approves: z.boolean(),
  settings: PhoneSettingsSchema,
})
export type AppDevice = z.infer<typeof AppDeviceSchema>

/** The tiny listener that is open only while the QR code is shown. */
export const LINK_PATH = '/app/v1/link'
/** base64url of the DER of an EC P-256 public key: always 91 bytes. */
const PublicKeySchema = z.string().regex(/^[A-Za-z0-9_-]{122}$/)
const MacSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
export const PhoneNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[^\p{C}\p{Zl}\p{Zp}]+$/u)
export const AppLinkRequestSchema = z
  .object({
    name: PhoneNameSchema,
    /** With its proof that the phone has it. Null: this phone has no fingerprint reader, and can't approve. */
    approval: z
      .object({
        key: PublicKeySchema,
        signature: PhoneSignatureSchema,
      })
      .strict()
      .nullable(),
    proof: MacSchema,
  })
  .strict()
export type AppLinkRequest = z.infer<typeof AppLinkRequestSchema>
export const AppLinkAnswerSchema = z.object({ nonce: MacSchema, proof: MacSchema })
export type AppLinkAnswer = z.infer<typeof AppLinkAnswerSchema>
export const AppLinkStateSchema = z.object({ state: z.enum(['asks', 'linked', 'refused']) })

/** The text of the QR code, as JSON. */
export const LinkCodeSchema = z.object({
  v: z.literal(1),
  /** SHA-256 of Score's public key (SPKI, DER). The phone speaks with nobody else. */
  key: MacSchema,
  secret: MacSchema,
  /** For linking, in the home network. */
  link: z.array(z.string()).min(1),
  /** The door, at home and away. */
  home: z.array(z.string()),
  outside: z.string().nullable(),
})
export type LinkCode = z.infer<typeof LinkCodeSchema>
