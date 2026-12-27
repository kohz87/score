import { z } from 'zod'
import { KnowledgeHistoryStatusSchema } from './knowledge.ts'
import { KNOWLEDGE_TAGS_MAX, KnowledgeTagInputSchema } from './knowledge-tags.ts'
import { SendKeySchema } from './phone-app.ts'
import { AgentIdSchema } from './types.ts'

// Knowledge in the app (decision 238): notes, and what agents remember. The promise of `phone-app.ts` holds here too: add fields,
// never take one away or change what it means. Nothing here changes what agents may do with a note.

const at = z.iso.datetime()
const path = z.string().min(1).max(1024)
const etag = z.string().min(1).max(64)
const count = z.int().nonnegative()
/** A version of Git, or of a memory. */
const commit = z.string().regex(/^[0-9a-f]{7,64}$/)

export const APP_NOTES_MAX = 3000
export const APP_NOTES_FOUND = 50
/** Signs of a text without its pictures. A longer one can only be read on the phone, and only its beginning is sent. */
export const APP_NOTE_MAX = 256_000
export const APP_NOTE_CHANGES = 500
export const APP_NOTE_INSERT = 64_000
/** What stands for a picture in the text that a phone gets. Which of these signs are pictures is said by `pictures` alone. */
export const APP_PICTURE_SIGN = '\uFFFC'

export const AppNoteRowSchema = z.object({
  path,
  title: z.string(),
  changed: at,
  tags: z.array(z.string()),
  /** No agent can read it. */
  hidden: z.boolean(),
})
export type AppNoteRow = z.infer<typeof AppNoteRowSchema>
/** Without what agents remember: that is `GET /memory/:agentId`. */
export const AppNotesSchema = z.object({
  folders: z.array(path),
  /** The one that changed last first. */
  notes: z.array(AppNoteRowSchema).max(APP_NOTES_MAX),
  /** The one on most notes first. */
  tags: z.array(z.object({ tag: z.string(), count: z.int().positive() })),
  memory: z.array(z.object({ agentId: AgentIdSchema, count })),
  /** There are more notes than these. */
  more: z.boolean(),
  /** PDFs, pictures and other files beside the notes: they open on the web. */
  files: z.array(z.object({ path, changed: at })).max(APP_NOTES_MAX),
})
export type AppNotes = z.infer<typeof AppNotesSchema>

/** Words, and tags as `#tag`. */
export const AppNoteSearchQuerySchema = z.object({ q: z.string().max(200) }).strict()
export const AppNoteSearchSchema = z.object({
  items: z
    .array(
      z.object({
        ...{ path, title: z.string(), changed: at },
        /** Where it was found; `hit`: this piece is what was looked for. Empty: only a tag was. */
        line: z.array(z.object({ text: z.string(), hit: z.boolean() })),
      }),
    )
    .max(APP_NOTES_FOUND),
  /** How many there are in all. */
  count,
})
export type AppNoteSearch = z.infer<typeof AppNoteSearchSchema>

export const AppNoteQuerySchema = z.object({ path }).strict()
/**
 * `text` is the note without its properties, with one `APP_PICTURE_SIGN` in the place of each picture. Every offset, here and in
 * a change, counts UTF-16 units of this very text; its line ends are those of the file.
 */
export const AppNoteSchema = z.object({
  path,
  title: z.string(),
  /** Where the title comes from: a move changes only a `name`. */
  titleFrom: z.enum(['name', 'heading', 'properties']),
  etag,
  text: z.string(),
  /** In the order of the text. `n`: for `GET /notes/picture`, as long as the etag is this one. */
  pictures: z.array(
    z.object({ at: count, n: count, alt: z.string(), type: z.string(), bytes: count }),
  ),
  /** How many properties it has beside its tags. */
  properties: count,
  tags: z.array(z.string()),
  /** Each link as written, and the note it leads to; null: there is none. */
  links: z.array(z.object({ target: z.string(), path: path.nullable() })),
  linkedFrom: z.array(z.object({ path, title: z.string(), line: z.string(), changed: at })),
  /** Why it can't be changed here. `long`: `text` is only its beginning. `coding`: the file isn't clean UTF-8. `memory`: an agent
   *  remembers it. */
  readOnly: z.enum(['long', 'coding', 'memory']).nullable(),
  hidden: z.boolean(),
  /** The main agent can read it, so it can be asked about it. */
  mainAgentReads: z.boolean(),
})
export type AppNote = z.infer<typeof AppNoteSchema>
export const AppNotePictureQuerySchema = z
  .object({
    ...{ path, etag },
    n: z
      .string()
      .regex(/^\d{1,9}$/)
      .transform(Number),
  })
  .strict()

/**
 * One change of the text that has this etag. `picture`: the id of a file that this phone brought with `POST /files`. It goes where
 * `insert` has its one `APP_PICTURE_SIGN`, or behind `insert` when that has none.
 */
export const AppNoteChangeSchema = z
  .object({ from: count, to: count, insert: z.string(), picture: z.uuid().optional() })
  .strict()
  .refine(({ from, to }) => from <= to, 'It ends before it begins.')
  .refine(
    ({ insert, picture }) => picture === undefined || insert.split(APP_PICTURE_SIGN).length <= 2,
    'One change brings one picture.',
  )
export type AppNoteChange = z.infer<typeof AppNoteChangeSchema>
export const AppNoteSaveRequestSchema = z
  .object({
    ...{ path, etag },
    /** In order, and none over another one. All offsets are those of the text before any of them. */
    changes: z
      .array(AppNoteChangeSchema)
      .min(1)
      .max(APP_NOTE_CHANGES)
      .refine((all) => all.every(({ from }, n) => n === 0 || from >= all[n - 1]!.to))
      .refine((all) => all.reduce((sum, { insert }) => sum + insert.length, 0) <= APP_NOTE_INSERT),
  })
  .strict()
export type AppNoteSaveRequest = z.infer<typeof AppNoteSaveRequestSchema>
/** `history` other than `committed` and `unchanged`: it is saved, but this version isn't kept beside the older ones. */
export const AppNoteSavedSchema = z.object({ etag, history: KnowledgeHistoryStatusSchema })
export type AppNoteSaved = z.infer<typeof AppNoteSavedSchema>
/** Beside `error` in a 409 `changed`: the etag that the note has now. */
export const AppNoteChangedSchema = z.object({ etag })

export const AppNoteNewRequestSchema = z
  .object({
    key: SendKeySchema,
    /** Empty: beside the folders. */
    folder: z.string().max(1024),
    /** Becomes the name of the file. Empty: "Untitled". A name that is taken gets a number. */
    title: z.string().max(300),
    text: z.string().max(APP_NOTE_INSERT),
    /**
     * The note this text came from, when it came from one: "Keep both", and "Save as a new note" after that one was deleted. Always
     * say it. The new note is hidden from agents when that one is or ever was; also when it is gone, unless Score deleted it and knows
     * that agents could read it.
     */
    from: path.optional(),
  })
  .strict()
/**
 * True when agents could read this text before and can't now: say it, for it is opened to them on the web only. Of a new note: its place
 * was hidden, or the note its text came from was hidden once or can't be found.
 */
const nowHidden = z.boolean()
/** `id`: its path. */
export const AppNoteMadeSchema = z.object({ id: path, nowHidden })

export const AppNoteTagRequestSchema = z
  .object({
    path,
    add: z.array(KnowledgeTagInputSchema).max(KNOWLEDGE_TAGS_MAX).default([]),
    remove: z.array(KnowledgeTagInputSchema).max(KNOWLEDGE_TAGS_MAX).default([]),
  })
  .strict()
export const AppNoteTaggedSchema = z.object({ etag, tags: z.array(z.string()) })

export const AppNoteMoveRequestSchema = z
  .object({
    ...{ key: SendKeySchema, path, etag },
    /** The whole new path with `.md`, for another folder, another name, or both. */
    to: path,
  })
  .strict()
export const AppNoteMovedSchema = z.object({ path, etag, nowHidden })

export const AppNoteDeleteRequestSchema = z.object({ key: SendKeySchema, path, etag }).strict()
/** With this one it is brought back. */
export const AppNoteDeletedSchema = z.object({ commit })
/** Of the last 30 days, the newest first. */
export const AppNotesDeletedSchema = z.object({
  items: z.array(z.object({ path, title: z.string(), at, commit })).max(50),
})
export type AppNotesDeleted = z.infer<typeof AppNotesDeletedSchema>
export const AppNoteBringBackRequestSchema = z.object({ key: SendKeySchema, path, commit }).strict()
export const AppNoteBroughtBackSchema = z.object({ path, etag, nowHidden })

export const AppNoteVersionsSchema = z.object({
  /** The newest first. `by`: the name of who changed it. `words`: what was done. */
  items: z.array(z.object({ commit, at, by: z.string(), words: z.string() })).max(100),
})
export type AppNoteVersions = z.infer<typeof AppNoteVersionsSchema>
export const AppNoteVersionQuerySchema = z.object({ path, commit }).strict()
/** As `text` of a note, at most `APP_NOTE_MAX` signs of it. */
export const AppNoteVersionSchema = z.object({ text: z.string() })
export const AppNoteRestoreRequestSchema = z
  .object({ key: SendKeySchema, path, etag, commit })
  .strict()
export const AppNoteRestoredSchema = z.object({ etag, nowHidden })

export const AppMemoryFactSchema = z.object({
  /** The note it stands in. */
  path,
  /** Which one it is: the same words in a note have the same one, wherever they stand. */
  line: z.string().min(1).max(64),
  text: z.string(),
  /** Of that note; for `correct`. */
  etag,
  /** How it got there: "You wrote this", "Learned from a chat". */
  from: z.object({ words: z.string(), at, chatId: z.string().min(1).max(256).nullable() }),
})
export type AppMemoryFact = z.infer<typeof AppMemoryFactSchema>
export const APP_FACTS_MAX = 1000
export const AppMemorySchema = z.object({
  /** `away`: what it remembers can't be read right now. */
  state: z.enum(['ready', 'away']),
  /** `score`: all of it is here. `program`: its coding program keeps something for itself as well. `outside`: Hermes keeps it, and
   *  it can't be changed here. */
  kept: z.enum(['score', 'program', 'outside']),
  facts: z.array(AppMemoryFactSchema).max(APP_FACTS_MAX),
  /** Whether Knowledge's Git has an older copy, which forgetting leaves there: say it before. `maybe`: it can't be said. */
  git: z.enum(['yes', 'no', 'maybe']),
})
export type AppMemory = z.infer<typeof AppMemorySchema>
const line = AppMemoryFactSchema.shape.line
export const AppMemoryCorrectRequestSchema = z
  .object({
    ...{ key: SendKeySchema, path, line, etag },
    /** One line. */
    text: z
      .string()
      .max(4000)
      .refine((text) => text.trim() !== '' && !/[\n\r\v\f\u0085\u2028\u2029\0]/.test(text)),
  })
  .strict()
export const AppMemoryCorrectedSchema = z.object({ etag })
/** For good. The answer is 204, also when it was gone already. */
export const AppMemoryForgetRequestSchema = z.object({ key: SendKeySchema, path, line }).strict()
