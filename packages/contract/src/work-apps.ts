import { z } from 'zod'

// How the app of a project is started, so that an agent can look at it in long work (decision 250; contract section 8).

export const WORK_APP_COMMAND_MAX = 300
export const WORK_APP_VALUES_MAX = 30
export const WORK_APP_PREPARE_MAX = 10
const FolderSchema = z.string().min(1).max(4096)
const NameSchema = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/, 'A name has letters, digits and _.')

/** Runs before the app, each time it starts; `onlyNew`: only while the database is new (decision 252). */
const PrepareSchema = z.strictObject({
  command: z.string().trim().min(1).max(WORK_APP_COMMAND_MAX),
  onlyNew: z.boolean(),
})

export const WorkAppSchema = z.object({
  command: z.string(),
  /** `http://localhost:3000` */
  address: z.string(),
  /** Names of the values that a person gave it. The values themselves are never sent. */
  values: z.array(z.string()),
  /** The variable that gets the address of a PostgreSQL of its own; null: it has none. */
  database: z.string().nullable(),
  prepare: z.array(PrepareSchema),
})
export type WorkApp = z.infer<typeof WorkAppSchema>
export const WorkAppsSchema = z.object({
  /** Why no app can run on this computer now, or null. */
  unready: z.string().nullable(),
  /** The command that a person runs on this computer before an app can have a database; null: it can. */
  needsPostgres: z.string().nullable(),
  /** The folders this agent works in, by their real paths. `app` null: Score doesn't know how to start it. */
  folders: z.array(z.object({ folder: z.string(), app: WorkAppSchema.nullable() })),
})
export type WorkApps = z.infer<typeof WorkAppsSchema>

export const WorkAppPutSchema = z.strictObject({
  folder: FolderSchema,
  command: z.string().trim().min(1).max(WORK_APP_COMMAND_MAX),
  address: z.string().trim().min(1).max(200),
  /** All of them. One without `value` keeps the value it has. */
  values: z
    .array(
      z.strictObject({
        name: NameSchema,
        value: z.string().min(1).max(4000).refine((text) => !text.includes('\0')).optional(), // prettier-ignore
      }),
    )
    .max(WORK_APP_VALUES_MAX)
    .refine((all) => new Set(all.map(({ name }) => name)).size === all.length, 'Each name once.'),
  database: NameSchema.nullable().default(null),
  prepare: z.array(PrepareSchema).max(WORK_APP_PREPARE_MAX).default([]),
  /** The security password. */
  password: z.string().min(1).max(1024),
})
export type WorkAppPut = z.infer<typeof WorkAppPutSchema>
export const WorkAppDropSchema = z.strictObject({ folder: FolderSchema })
