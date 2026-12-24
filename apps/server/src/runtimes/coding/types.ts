import { EffortWordSchema } from '@score/contract'
import type {
  CodingPermission,
  CodingQuotaWindow,
  CodingRuntime,
  CodingSignedIn,
} from '@score/contract'
import type { TokenCount } from '../../domain/coding-count.ts'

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
      /** What a Watch frame can be built from. */
      detail?: ToolDetail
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
  /** Browser or web tools (Antigravity): a generic browser frame, with the URL when the call named one. */
  | { type: 'browser'; url: string | null }

export interface UsageReading {
  groups: {
    name: string
    fiveHourRemainingPercent: number | null
    fiveHourResets: string | null
    weeklyRemainingPercent: number | null
    weeklyResets: string | null
  }[]
  text: string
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
  /** The latest quota windows the CLI reported in this stream (PLAN 8.1), if any. Never affects a verdict. */
  quota?(): CodingQuotaWindow[] | null
  /** Bytes the parser (and the candidate result it produced) currently hold; the installation budget charges this. */
  retainedBytes?(): number
}

export interface DriverRunOptions {
  workspace: string
  /** The turn's prompt. Drivers with `promptVia: 'argv'` put it in the argument vector; the rest ignore it (stdin). */
  prompt: string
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

export interface CodingDriver {
  readonly runtime: CodingRuntime
  readonly label: string
  readonly executable: string
  /** Exact versions Score was tested with. */
  readonly testedVersions: readonly string[]
  /** Whether Score can run this CLI at all. */
  readonly supported: boolean
  readonly quota: string
  /** Where the prompt goes. stdin is the rule; Antigravity's `-p` takes it as an argument (contract §8). */
  readonly promptVia: 'stdin' | 'argv'
  /** Permission levels live-verified for this CLI. Others are shown disabled and refused (PLAN 7.6). */
  readonly verifiedPermissions: readonly CodingPermission[]
  /** Extra warning where the CLI is chosen (what it can do beyond editing files). */
  readonly warning: string | null
  /** Creating an agent needs the "it can read every file you can" acknowledgement. */
  /** True when the agent can read files outside its workspace at this level, so adding it needs the person's
   *  acknowledgement (every runtime today). */
  readonly requiresReadAck: (permission: CodingPermission) => boolean
  /** What the person is asked to confirm, where it isn't that the agent can read every file of theirs. */
  readonly acknowledge?: string
  /** Whether the CLI can print its own quota, and how (never a model turn). */
  readonly usage?: { args: readonly string[]; parse(output: string): UsageReading }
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
  /** `--version` output to a bare version string, or null when it doesn't look like this CLI. */
  parseVersion(output: string): string | null
  /**
   * The CLI's own message when asked to resume a session it doesn't have, matched against the whole trimmed message
   * from the start. Only this (before any output or tool call) allows a fresh launch; absent = never.
   */
  readonly resumeRefusal?: RegExp
  /** Present for the runtimes that can take orchestration steps (7.7b): Claude Code and Codex. */
  readonly worker?: WorkerDeclaration
  /** The same check of a new version for a runtime that takes no steps (Antigravity, RT.CC-2); `worker` has its own. */
  readonly helpCheck?: Pick<WorkerDeclaration, 'versions' | 'help'>
  /**
   * How the owner's role and instructions reach the CLI (PLAN 8.8). `file`: the driver has a flag that takes a file.
   * Absent: no such flag, so Score puts the block in front of the first message of a session.
   */
  readonly instructions?: 'file'
  /** What Score asks of this CLI with every message at a level, in one or two sentences; null for nothing. */
  levelNote?(permission: CodingPermission): string | null
  /** Its turns run only inside Score's own lock (RT.CC-4), at every level it offers; without the lock there is no turn. */
  readonly onlyLocked?: true
  /** It may keep a plan in its own folder and answer with the address of that; the chat then says so. */
  readonly keepsOwnPlans?: true
  /** Argument vector after the executable. The prompt is never in it: it goes to stdin. */
  buildArgs(options: DriverRunOptions): string[]
  createParser(options: { cwd: string }): LineParser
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
