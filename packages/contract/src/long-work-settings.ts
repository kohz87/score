import { z } from 'zod'

// §8 The settings of long work on an agent's page (decision 245). Only a person at a computer switches anything on.

/** The longest command the list takes. */
export const LONG_COMMAND_MAX = 300
const Text = z.string().max(1000)
const Path = z.string().min(1).max(4096)

export const LongCommandSchema = z.object({
  id: z.string().min(1).max(64),
  command: z.string().min(1).max(LONG_COMMAND_MAX),
  folder: Path,
  usedAt: z.iso.datetime().nullable(),
})
export type LongCommand = z.infer<typeof LongCommandSchema>

/** A made-up command that was shown to a folder's checks. It never ran. */
export const TriedCommandSchema = z.object({
  command: Text,
  /** `allowed`: no check minded. `broken`: a check itself failed. */
  outcome: z.enum(['refused', 'asks', 'allowed', 'broken']),
  /** The check that said so, by its file. */
  by: Text.nullable(),
  /** The check's own words. */
  words: Text.nullable(),
})
export const FolderRulesSchema = z.object({
  folder: Path,
  /** `new`: not tried. `none`: tried, and there are no checks. `changed`: another file than when it was tried. */
  state: z.enum(['new', 'passed', 'failed', 'none', 'changed']),
  triedAt: z.iso.datetime().nullable(),
  /** Names only, never what is in them. */
  instructions: z.array(Text),
  before: z.array(Text),
  after: z.array(Text),
  changed: z.array(Text),
  tried: z.array(TriedCommandSchema),
  /** What the person should know about these checks. */
  notes: z.array(Text),
})
export type FolderRules = z.infer<typeof FolderRulesSchema>

/** `GET /api/coding-agents/:agentId/long-work`, and the answer to each change. */
export const LongWorkSettingsSchema = z.object({
  /** False: this agent's program has no long work. */
  offered: z.boolean(),
  on: z.boolean(),
  /** On, but the folder's rules have to be tried first. */
  paused: z.boolean(),
  background: z.boolean(),
  mostAtOnce: z.int().positive(),
  /** What else keeps it from being switched on, in sentences. */
  missing: z.array(Text),
  rules: FolderRulesSchema,
  commands: z.array(LongCommandSchema),
  /** Where a command can be allowed: its own folder first, then its projects. */
  folders: z.array(Path).min(1),
  /** Why the list has no effect for this agent now, or null. */
  listNote: Text.nullable(),
})
export type LongWorkSettings = z.infer<typeof LongWorkSettingsSchema>

const Password = z.string().min(1).max(1024)
/** Off needs no password. */
export const LongWorkSwitchSchema = z.discriminatedUnion('on', [
  z.strictObject({ on: z.literal(true), password: Password }),
  z.strictObject({ on: z.literal(false) }),
])
export type LongWorkSwitch = z.infer<typeof LongWorkSwitchSchema>
export const LongCommandAddSchema = z.strictObject({
  command: z.string().min(1).max(LONG_COMMAND_MAX),
  folder: Path,
  password: Password,
})
export type LongCommandAdd = z.infer<typeof LongCommandAddSchema>

/**
 * `check`: for "Done when", after each round. `start`: it prepares a goal's copy, at its start and after a change of the lock file.
 * `app`: before the app that agents look at, each time it starts; `new`: the same, only while the app's database is new.
 */
const RunsSchema = z.enum(['check', 'start', 'app', 'new'])
/** The most `app` and `new` commands of a folder. */
export const APP_COMMANDS_MAX = 10
/**
 * `GET /api/coding-agents/:agentId/goal-commands`, and the answer to each change: what Score itself may run for a goal. Each
 * belongs to a project's folder, whichever agent works there. They run in the order they were added.
 */
export const GoalCommandsSchema = z.object({
  commands: z.array(LongCommandSchema.omit({ usedAt: true }).extend({ runs: RunsSchema })),
  /** The agent's own folder first, then its projects. */
  folders: z.array(Path).min(1),
})
export type GoalCommands = z.infer<typeof GoalCommandsSchema>
export const GoalCommandAddSchema = LongCommandAddSchema.extend({ runs: RunsSchema })
export type GoalCommandAdd = z.infer<typeof GoalCommandAddSchema>

/** On a card: allowing it for good would add exactly this to the list. */
export const ForAgentSchema = z.object({ command: z.string().min(1), folder: Path })
