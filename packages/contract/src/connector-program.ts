import { z } from 'zod'
import { McpServerIdSchema } from './mcp-server-id.ts'

// Connectors that are programs on this computer (RT.R3-11; contract section 24). A value of the environment is only ever in a
// request; an answer has the names alone.

const LIMITS = { args: 64, env: 32, folders: 8 } as const

/** What is shown is what runs: nothing that can't be seen, and nothing that ends a line. */
const Shown = z.string().regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\p{Co}\p{Cn}]*$/u)
const Command = Shown.min(1).max(1024)
const Arg = Shown.max(4096)
const FullPath = Shown.min(2).max(1024).regex(/^[/~]/)
const EnvName = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
  .max(128)
const EnvValue = z
  .string()
  .regex(/^[^\0]*$/)
  .max(8192)
const Password = z.string().min(1).max(1024)
const Digest = z.string().regex(/^[a-f0-9]{64}$/)

/** `internet`: public addresses only, never this computer or its network. */
export const ProgramNetworkSchema = z.enum(['none', 'internet'])
export type ProgramNetwork = z.infer<typeof ProgramNetworkSchema>
export const ProgramFolderSchema = z.strictObject({
  path: FullPath,
  /** False: it can only read there. */
  write: z.boolean(),
})
export type ProgramFolder = z.infer<typeof ProgramFolderSchema>

export const ConnectorProgramSchema = z.object({
  command: Command,
  args: z.array(Arg),
  /** The names alone. */
  env: z.array(EnvName),
  network: ProgramNetworkSchema,
  folders: z.array(ProgramFolderSchema),
  /** The folder it was copied from. Score runs the copy. */
  source: FullPath.nullable(),
  /** What `npx` or `uvx` fetches from the internet; null for any other command. */
  fetches: z
    .object({ from: z.enum(['npm', 'PyPI']), name: z.string(), version: z.string() })
    .nullable(),
  /** What was copied or fetched, and runs from then on. */
  code: z.object({ files: z.number().int(), bytes: z.number().int() }).nullable(),
  /**
   * `fetch`: its code isn't here yet. `approve`: a person has to say yes to exactly this. `broken`: Score can't read what it
   * stored of it, so nothing here but `problem` says anything; it can only be removed.
   */
  state: z.enum(['fetch', 'approve', 'ready', 'broken']),
  /** When it was last changed: since then it waits, if it does. Null: nobody knows. */
  changedAt: z.string().nullable(),
  /** An earlier version of it kept things in its own folder: the yes says whether they stay (`keep`). */
  stored: z.boolean(),
  /** Of all that is approved together: another one asks again. */
  digest: Digest,
  running: z.boolean(),
  /** Why it doesn't run, as a sentence. */
  problem: z.string().nullable(),
  /** The end of what it wrote beside its answers, without secrets. */
  said: z.string(),
})
export type ConnectorProgram = z.infer<typeof ConnectorProgramSchema>

const unique = <T>(list: readonly T[], of: (one: T) => string) =>
  new Set(list.map(of)).size === list.length
const parts = {
  command: Command,
  args: z.array(Arg).max(LIMITS.args),
  network: ProgramNetworkSchema,
  folders: z
    .array(ProgramFolderSchema)
    .max(LIMITS.folders)
    .refine((all) => unique(all, ({ path }) => path)),
  /** A folder with the program in it. It is copied now, and only the copy runs. */
  source: FullPath.optional(),
  /** Needed for every program, whatever it is. */
  password: Password,
}
export const CreateProgramRequestSchema = z.strictObject({
  id: McpServerIdSchema,
  label: z.string().min(1).max(80),
  env: z
    .array(z.strictObject({ name: EnvName, value: EnvValue }))
    .max(LIMITS.env)
    .refine((all) => unique(all, ({ name }) => name)),
  ...parts,
})
export type CreateProgramRequest = z.infer<typeof CreateProgramRequestSchema>

/** All of it, as it should be from now on. It waits for a person's yes again. */
export const PutProgramRequestSchema = z.strictObject({
  env: z
    // Without a value: the stored one stays.
    .array(z.strictObject({ name: EnvName, value: EnvValue.optional() }))
    .max(LIMITS.env)
    .refine((all) => unique(all, ({ name }) => name)),
  ...parts,
})
export type PutProgramRequest = z.infer<typeof PutProgramRequestSchema>

/** Fetches the code of an `npx` or `uvx` command. Nothing of it runs. */
export const FetchProgramRequestSchema = z.strictObject({ digest: Digest })
export type FetchProgramRequest = z.infer<typeof FetchProgramRequestSchema>
/** The person's yes to the program with this digest, as the page showed it. */
export const ApproveProgramRequestSchema = z.strictObject({
  digest: Digest,
  password: Password,
  /** What an earlier version stored in its own folder stays. Without it this one starts with an empty folder. */
  keep: z.boolean().optional(),
})
export type ApproveProgramRequest = z.infer<typeof ApproveProgramRequestSchema>
