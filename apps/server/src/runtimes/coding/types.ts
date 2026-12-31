import { EffortWordSchema } from '@score/contract'
import type {
  CodingPermission,
  CodingQuotaWindow,
  CodingRuntime,
  CodingSignedIn,
} from '@score/contract'
import type { TokenCount } from '../../domain/coding-count.ts'
import type { ScreenLaunch } from './screen/types.ts'
import type { ParserNotes } from './unknown-record.ts'

/**
 * What a driver makes of one CLI stream line. Drivers are the only code that knows a CLI's flags and event shapes
 * (same rule as D2.1 for Hermes); everything past this type is runtime-neutral.
 */
export type CodingEvent =
  | { kind: 'session'; sessionId: string; model?: string }
  | { kind: 'text'; text: string }
  | { kind: 'thinking'; text: string }
  | {
      kind: 'tool_start'
      /** The CLI's own call id; pairs a start with its end. */
      callId: string
      /** The Agent tool call this call ran under (a sub-agent's own tool call), when the CLI says so. */
      parentCallId?: string
      tool: string
      /** A short, human-readable summary of the arguments (redacted by the translator). */
      preview: string
      /** What the program itself calls this step, in its words; absent: it gave none. */
      says?: string
      /** What a Watch frame can be built from. */
      detail?: ToolDetail
      /** The command, read before anything was taken out of it, brings words of the web (`boundEvent`). */
      fetches?: true
    }
  | {
      kind: 'tool_end'
      callId: string
      parentCallId?: string
      ok: boolean
      preview: string
      exitCode?: number | null
    }
  | {
      /**
       * A sub-agent's progress (Claude Code `task_*` records), keyed by the Agent tool call that started it. Only the
       * sub-agent's own status: it never decides the turn (the result record does).
       */
      kind: 'subagent'
      callId: string
      status: 'running' | 'done' | 'failed'
      description?: string
      subagentType?: string
      toolCalls?: number
      durationMs?: number
      totalTokens?: number
    }
  | {
      kind: 'usage'
      inputTokens: number
      outputTokens: number
      /** The total of the CLI's session so far. */
      costUsd?: number
      /** The same for each model, with the cached share (RT.U1-36); left out when the CLI gave no count. */
      counts?: TokenCount[]
      /** The counts are totals of the CLI's session so far, not of this turn. */
      ofSession?: true
      /** The CLI's own time to first token (Claude Code's `ttft_ms`). */
      ttftMs?: number
    }
  /** How much of its chat the program held with this message. */
  | { kind: 'size'; used: number; model: string | null }
  /** What the model of the chat can hold. */
  | { kind: 'window'; tokens: number }
  /** The program summed up the older part of its chat and goes on with that; `before`: its own count of what stood there. */
  | { kind: 'shortened'; byYou: boolean; before: number | null }
  | { kind: 'summary'; text: string }
  | { kind: 'not_shortened'; said: string | null }
  | {
      kind: 'result'
      ok: boolean
      text?: string
      error?: string
      /**
       * The pinned driver's acceptance rule (7.7a §6): whether this result may be used at all and which text is the
       * authoritative reply. Absent = not eligible (defaults never imply success).
       */
      verdict?: ResultVerdict
    }

export interface ResultVerdict {
  eligible: boolean
  /** The authoritative reply when eligible. */
  reply: string | null
  /** Why not, when not eligible. */
  reason: string | null
}

export type ToolDetail =
  | { type: 'command'; command: string; cwd?: string }
  | { type: 'write'; path: string; content: string }
  | { type: 'replace'; path: string; oldString: string; newString: string }
  | { type: 'file'; path: string; change: 'add' | 'update' | 'delete' }

export interface ParserOptions {
  cwd: string
  /** Whether Score gave this launch the tools for its notes: only then a tool with their names is one of them. */
  memory?: () => boolean
}

export interface LineParser {
  /** One non-empty stdout line. Unknown or malformed lines yield nothing and are counted. */
  parse(line: string): CodingEvent[]
  readonly stats: { unknown: number; malformed: number }
  /**
   * Why nothing this attempt produced may be authoritative, judged over the whole stream processed so far (a record that
   * was dropped or invalid, also after the result). Asked once the stream is complete; null = no loss seen.
   */
  lossReason?(): string | null
  /**
   * What only the whole stream can say (long work): several results, one answer. Asked once, after the program ended and before
   * `lossReason`.
   */
  finish?(): CodingEvent[]
  /** What the program sent beside the answer that Score doesn't know, or that it only passes on (decision 255). */
  notes?(): ParserNotes
  /** The latest quota windows the CLI reported in this stream (PLAN 8.1), if any. Never affects a verdict. */
  quota?(): CodingQuotaWindow[] | null
  /** Bytes the parser (and the candidate result it produced) currently hold; the installation budget charges this. */
  retainedBytes?(): number
}

export interface DriverRunOptions {
  workspace: string
  permission: CodingPermission
  model: string | null
  /** Reasoning effort for the CLI (`--effort` / `model_reasoning_effort`); null/absent = send nothing. Not part of the worker policy. */
  effort?: string | null
  /** Decision 173: the job or the agent has turned subagents off; a driver that can enforce it does. */
  subagentsOff?: boolean
  /** The CLI's own session id from an earlier turn, to resume. */
  sessionId: string | null
  /** Extra settings file the driver wants (Claude Code deny rules), written by the caller before the spawn. */
  settingsPath: string | null
  /** Absolute folders the CLI must never read or write (Score's, the agent runtime's, SSH). */
  denyPaths: readonly string[]
  /** Absolute file patterns off limits too (the CLIs' own login files). */
  denyFiles: readonly string[]
  /**
   * More that the CLI must never write, for a driver that has rules of its own: what decides what it asks, and folders that no
   * workspace may be in. Not part of the worker policy: it only takes something away.
   */
  denyWrites?: { folders: readonly string[]; settings: readonly string[] }
  /**
   * An orchestration worker launch (7.7b §3): the driver adds the flags that turn off what the CLI would otherwise read
   * on its own (see `CodingDriver.worker`). Chat turns never set it.
   */
  worker?: boolean
  /**
   * The owner's role and instructions as a file the CLI reads (PLAN 8.8): only for a driver with `instructions: 'file'`.
   * Null/absent = nothing is added to the argument vector.
   */
  instructionsFile?: string | null
  /** A resumed session whose recorded system prompt must be rendered again so an edit (or a removal) applies. */
  refreshSystemPrompt?: boolean
  /** The program's questions go to Score's bridge, which this MCP file names (RT.CC-11). Only at `workspace-write`. */
  askConfig?: string | null
  /** The screen that Score lends the agent for this turn (decision 249). Never of a worker. */
  screen?: ScreenLaunch | null
  /** The agent's own notes in Knowledge as a tool. Never of a worker. */
  memory?: ScreenLaunch | null
  /** Long work (LW-2): its input stays open; `asks`: its questions come over the same line. */
  long?: { asks: boolean } | null
  /** Files of the person's pictures, for a program with an option for them; the prompt names them too. Never of a worker. */
  pictures?: readonly string[]
  /** 3.14.1 (decision 151): the advisor model on call (Claude Code's `--advisor`); null/absent = none. */
  advisorModel?: string | null
}

/** Where a worker's CLI looks for configuration: the user's home, the workspace, the allow-listed environment. */
export interface WorkerContext {
  home: string
  workspace: string
  env: Readonly<Record<string, string>>
}

/**
 * What a driver does about the CLI's own configuration for an orchestration worker (7.7b §3). It is declared per pinned
 * CLI version and was checked against the installed CLI's `--help` output only (never a prompt). A configuration source the
 * CLI may still read is bound by file identity (stat: dev, ino, size, mtime, or absent; never read), so any change shows
 * as "agent changed".
 */
export interface WorkerDeclaration {
  /** The CLI versions this declaration holds for; any other version is `reach_unverifiable`. */
  readonly versions: readonly string[]
  /** What the driver turns off for a worker launch, with the `--help` text that documents the flag. */
  readonly neutralised: readonly { source: string; flag: string; evidence: string }[]
  /** Configuration the CLI may still read, as absolute paths. Credential files are never listed. */
  bound(context: WorkerContext): readonly string[]
  /** What the worker can reach, in plain words, and whether that goes beyond its workspace. */
  reach(permission: CodingPermission, workspace: string): { text: string; beyondWorkspace: boolean }
  /**
   * 3.7.7 (decision 138): how Score checks a version not in `versions` itself. `<cli> …args` (help only, never a prompt)
   * must still document every flag a worker launch relies on, each with these phrases in its own entry (whitespace
   * collapsed). A phrase with several wordings holds when one of them stands there: a version may say the same in other
   * words. The same check the lead did by hand for each release; it can't see a new default-on configuration source.
   */
  readonly help: {
    readonly args: readonly string[]
    readonly flags: readonly { readonly flag: string; readonly phrases: readonly HelpPhrase[] }[]
  }
}
export type HelpPhrase = string | readonly string[]

/** How a program puts its permission questions to somebody (RT.CC-11), checked like `WorkerDeclaration.help`. */
export interface AskDeclaration {
  /** Tried with the real program. */
  readonly versions: readonly string[]
  readonly help: WorkerDeclaration['help']
}

/** Who else reads the records of long work: the host and what the turn does now. */
export interface LongListener {
  /** Before the events of the record are saved. */
  record(value: unknown): void
  /** A turn of the program ended with a result. */
  result(): void
}

/** How a program works long (LW-2): with its input open, for as long as it takes. */
export interface LongDeclaration {
  /** Tried with the real program: its records and its questions. No other version is started this way. */
  readonly versions: readonly string[]
  /** Instead of `runEnv`. */
  readonly env: Readonly<Record<string, string>>
  /** The settings of one turn. `hook` looks at each command before it runs. */
  settings(
    denyPaths: readonly string[],
    denyFiles: readonly string[],
    hook: object,
    /** Its commands run in the box, where the settings of the project can't be changed. */
    boxed?: boolean,
  ): string
  /** What it has to know, under the owner's instructions. `background`: whether commands may run beside its work. */
  note(background: boolean): string
  createParser(options: ParserOptions, listener: LongListener): LineParser
}

/** The calls of its tools and their results, or items that hold the whole list, with a checklist in its messages while none comes. */
export type StepsAs = 'tools' | 'items'

export interface CodingDriver {
  readonly runtime: CodingRuntime
  readonly label: string
  readonly executable: string
  /** Exact versions Score was tested with. */
  readonly testedVersions: readonly string[]
  /** Whether Score can run this CLI at all. */
  readonly supported: boolean
  readonly quota: string
  /** It reads no instruction files in the folders above a Git repository, so Score's words have to name them. */
  readonly missesAbove?: boolean
  /** Permission levels live-verified for this CLI. Others are shown disabled and refused (PLAN 7.6). */
  readonly verifiedPermissions: readonly CodingPermission[]
  /** Creating an agent needs the "it can read every file you can" acknowledgement. */
  /** True when the agent can read files outside its workspace at this level, so adding it needs the person's
   *  acknowledgement (every runtime today). */
  readonly requiresReadAck: (permission: CodingPermission) => boolean
  /**
   * Its question "am I signed in?", which is never a prompt, and how the answer is read. `since`: the oldest version known
   * to have the question; an older one could take the words for a prompt, so it isn't asked.
   */
  readonly signInStatus?: {
    readonly args: readonly string[]
    readonly since?: string
    read(exitCode: number | null, stdout: string, stderr: string): CodingSignedIn
  }
  /** Environment every run of this CLI gets, on top of Score's clean child environment. */
  readonly runEnv?: Readonly<Record<string, string>>
  /** The variable in which it takes how many agents of its own may run at once (decision 270). */
  readonly atOnceAs?: string
  /** How its records tell of the to-do list that its agent keeps (decision 260). Absent: not at all. */
  readonly stepsAs?: StepsAs
  /** Added where the agent may keep one. */
  readonly stepsEnv?: Readonly<Record<string, string>>
  /** `--version` output to a bare version string, or null when it doesn't look like this CLI. */
  parseVersion(output: string): string | null
  /**
   * The CLI's own message when asked to resume a session it doesn't have, matched against the whole trimmed message
   * from the start. Only this (before any output or tool call) allows a fresh launch; absent = never.
   */
  readonly resumeRefusal?: RegExp
  /** Present for the runtimes that can take orchestration steps (7.7b): Claude Code and Codex. */
  readonly worker?: WorkerDeclaration
  /** Present when it can ask the person through Score; absent: what it may not do alone is refused. */
  readonly asks?: AskDeclaration
  /** Present when its commands can run in Score's box: since the version whose shell Score replaced in a real try (decision 266). */
  readonly box?: { readonly since: string }
  /** Present when it can be given its notes as a tool; an older version works without. */
  readonly memory?: { readonly since: string }
  /** Present when it can work long. */
  readonly long?: LongDeclaration
  /**
   * How the owner's role and instructions reach the CLI (PLAN 8.8). `file`: the driver has a flag that takes a file.
   * Absent: no such flag, so Score puts the block in front of the first message of a session.
   */
  readonly instructions?: 'file'
  /** Argument vector after the executable. The prompt is never in it: it goes to stdin. */
  buildArgs(options: DriverRunOptions): string[]
  createParser(options: ParserOptions): LineParser
  /** File names under `<score home>/coding/<agent>/` this driver wants written before a run. */
  settingsFile?(
    denyPaths: readonly string[],
    denyFiles: readonly string[],
  ): { name: string; content: string }
}

export const CODING_LIMITS = {
  /** Wall time of one turn. */
  maxTurnMs: 30 * 60_000,
  /** SIGINT, then SIGTERM after this long, then SIGKILL after this long again. */
  stopGraceMs: 5_000,
  /** One stdout line larger than this is dropped (and counted). */
  maxLineBytes: 16 * 1024 * 1024,
  /** All stdout of a turn. Past it the process is stopped. */
  maxOutputBytes: 32 * 1024 * 1024,
  /** Kept tail of stderr, for the failure notice. */
  stderrBytes: 8 * 1024,
} as const

/** The effort to put on argv: a strict lowercase word that the runtime lists, else nothing (never free text). */
export function checkedEffort(
  effort: string | null | undefined,
  allowed: readonly string[],
): string | null {
  if (!effort || !EffortWordSchema.safeParse(effort).success) return null
  return allowed.includes(effort) ? effort : null
}
