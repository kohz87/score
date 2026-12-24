import { execFile } from 'node:child_process'
import {
  OfferedCodingRuntimeSchema,
  type CliState,
  type CodingPermission,
  type CodingRuntime,
  type CodingRuntimeInfo,
  type CodingSignedIn,
  type SwitchedCodingRuntime,
} from '@score/contract'
import { isSwitched } from '../../engines/switches.ts'
import { DRIVERS, isAtLeast, isTestedVersion } from './drivers.ts'
import { buildChildEnv } from './env.ts'
import { resolveNativeExecutable, resolveOnPath } from './native-exec.ts'
import type { CodingDriver } from './types.ts'

export interface CliLocatorOptions {
  /** Test/fake mode only: a Node script that stands in for every CLI (`node <script> <runtime> <args…>`). */
  fakeCli?: string
  env?: NodeJS.ProcessEnv
  /** How long a version reading is reused. */
  cacheMs?: number
  clock?: () => number
  /**
   * How long `--version` may take before the CLI counts as not reporting one (default 10 s; 60 s with a fake CLI,
   * which is a Node script whose start-up alone can take seconds on a machine busy with other test runs).
   */
  probeTimeoutMs?: number
  /** Fake mode without a fake CLI: no CLI is ever started; every one reports this reason. */
  disabled?: string
  /**
   * The runtimes this server may start (RT.E1, decision 190). A runtime left out is turned off: it is never run, not even
   * for its version. Its agents, old runs, stops and recovery still work. Absent: every runtime (tests of the launcher).
   */
  offered?: readonly CodingRuntime[]
  /** Whether a person's switch is on (RT.CC-1), read at every question. It widens `offered`, and nothing else does. */
  switchedOn?: (runtime: SwitchedCodingRuntime) => boolean
}

/** What a real server always offers (RT.E1): set by `locatorForMode`. No environment variable widens it. */
export const OFFERED_CODING_RUNTIMES: readonly CodingRuntime[] = OfferedCodingRuntimeSchema.options

const LEVEL_NAMES: Readonly<Record<CodingPermission, string>> = {
  'read-only': '“Read only”',
  'workspace-write': '“Workspace write”',
  full: '“Full access”',
}

export interface DetectedCli {
  state: CliState
  version: string | null
  message: string | null
}

/** Finds the CLIs and reads their versions (`--version` only: nothing here ever sends a prompt). */
export class CliLocator {
  readonly fake: boolean
  private readonly cache = new Map<string, { at: number; value: DetectedCli }>()
  /** Questions on the way: whoever asks meanwhile waits for the same answer (RT.CC-5). */
  private readonly asking = new Map<string, Promise<DetectedCli>>()
  private readonly options: Required<Pick<CliLocatorOptions, 'cacheMs'>> & CliLocatorOptions

  constructor(options: CliLocatorOptions = {}) {
    this.options = { cacheMs: 60_000, ...options }
    this.fake = Boolean(options.fakeCli)
  }

  /** False for a runtime that is turned off (RT.E1): nothing below gives out or runs its program. */
  offers(driver: CodingDriver): boolean {
    const { offered, switchedOn } = this.options
    if (!driver.supported) return false
    if (offered === undefined || offered.includes(driver.runtime)) return true
    return isSwitched(driver.runtime) && switchedOn?.(driver.runtime) === true
  }

  /**
   * The executable and leading arguments for a driver. Every launch, probe and live session gets its program here or from
   * `nativeCommand`, so this refusal is the last one a turned-off runtime can meet.
   */
  command(driver: CodingDriver): { file: string; args: string[] } {
    if (!this.offers(driver)) throw new Error(turnedOff(driver))
    if (this.options.disabled) throw new Error(this.options.disabled)
    return this.options.fakeCli
      ? { file: process.execPath, args: [this.options.fakeCli, driver.runtime] }
      : { file: driver.executable, args: [] }
  }

  /**
   * `command()` for the fallback launch: the CLI's real native executable, or a refusal message. Fake mode runs its
   * Node stand-in as is. A launcher that spawns the engine could not be stopped when Score dies.
   */
  nativeCommand(
    driver: CodingDriver,
  ):
    | { ok: true; file: string; args: string[] }
    | { ok: false; cause: 'engine_off' | 'cli_missing'; message: string } {
    if (!this.offers(driver)) return { ok: false, cause: 'engine_off', message: turnedOff(driver) }
    const command = this.command(driver)
    if (this.fake) return { ok: true, ...command }
    const resolved = resolveNativeExecutable(
      driver.runtime,
      driver.label,
      command.file,
      (this.options.env ?? process.env).PATH,
    )
    return resolved.ok
      ? { ok: true, file: resolved.file, args: command.args }
      : { ...resolved, cause: 'cli_missing' }
  }

  /**
   * The program for a live session in a terminal, or null. Like every other start it is the fake one with a fake CLI, and
   * none where no program may be started: it never looks for the real one then (RT.CC-5).
   */
  interactive(driver: CodingDriver): { file: string; args: string[] } | null {
    if (this.options.disabled || !this.offers(driver)) return null
    const { file, args } = this.command(driver)
    const found = this.fake ? file : resolveOnPath(file, this.childEnv().PATH)
    return found === null ? null : { file: found, args }
  }

  childEnv(): Record<string, string> {
    return buildChildEnv(this.options.env ?? process.env, { fake: this.fake })
  }

  /**
   * The levels offered for a driver. The driver lists them; the owner's environment can take some away
   * (`SCORE_CODING_VERIFIED_ANTIGRAVITY=read-only`), and never adds one (RT.CC-4).
   */
  verifiedPermissions(driver: CodingDriver): CodingPermission[] {
    const raw = (this.options.env ?? process.env)[
      `SCORE_CODING_VERIFIED_${driver.runtime.replace(/-/g, '_').toUpperCase()}`
    ]
    if (raw === undefined) return [...driver.verifiedPermissions]
    const wanted = new Set(raw.split(',').map((item) => item.trim()))
    return driver.verifiedPermissions.filter((level) => wanted.has(level))
  }

  /** Why this level can't be had for a driver, or null. */
  levelProblem(driver: CodingDriver, level: CodingPermission): string | null {
    if (!driver.verifiedPermissions.includes(level))
      return `Score doesn’t run ${driver.label} with ${LEVEL_NAMES[level]}. Choose ${driver.verifiedPermissions.map((offered) => LEVEL_NAMES[offered]).join(' or ')} for this agent.`
    return this.verifiedPermissions(driver).includes(level)
      ? null
      : `${driver.label} is not verified for ${level} access yet.`
  }

  invalidate(): void {
    this.cache.clear()
    this.asking.clear()
  }

  /**
   * The CLI's help text (3.7.7), for the version check only: `args` are a declaration's help arguments, never a prompt.
   * Null when it can't be read; the caller never shows or stores the text.
   */
  async help(driver: CodingDriver, args: readonly string[]): Promise<string | null> {
    const answer = await this.ask(driver, args)
    if (answer?.exitCode !== 0) return null
    // `agy --help` writes it to stderr (1.6.1, 1.6.3).
    return answer.stdout.trim() === '' ? answer.stderr : answer.stdout
  }

  /**
   * Whether the program says it is signed in (RT.CX-1, RT.CC-1). Its text can quote a part of a key or name the account:
   * only the state leaves here.
   */
  async signedIn(driver: CodingDriver, signal?: AbortSignal): Promise<CodingSignedIn> {
    const question = driver.signInStatus
    if (!question) return 'unknown'
    if (question.since !== undefined) {
      // The program may have been replaced since the last look, and an older one would take the words for a prompt.
      const { version } = await this.detect(driver, { fresh: true })
      if (version === null || !isAtLeast(version, question.since)) return 'unknown'
    }
    const answer = await this.ask(driver, question.args, signal)
    return answer ? question.read(answer.exitCode, answer.stdout, answer.stderr) : 'unknown'
  }

  /** One short question that is never a prompt; null when the program can't be asked. */
  private ask(
    driver: CodingDriver,
    args: readonly string[],
    signal?: AbortSignal,
  ): Promise<{ exitCode: number | null; stdout: string; stderr: string } | null> {
    if (this.options.disabled || !this.offers(driver) || signal?.aborted)
      return Promise.resolve(null)
    const command = this.command(driver)
    const file = this.fake
      ? command.file
      : resolveOnPath(command.file, (this.options.env ?? process.env).PATH)
    if (file === null) return Promise.resolve(null)
    return new Promise((resolve) => {
      execFile(
        file,
        [...command.args, ...args],
        {
          env: this.childEnv(),
          timeout: this.options.probeTimeoutMs ?? (this.fake ? 60_000 : 10_000),
          maxBuffer: 512 * 1024,
          windowsHide: true,
          ...(signal ? { signal } : {}),
        },
        (error, stdout, stderr) => {
          const code = error === null ? 0 : error.code
          resolve({ exitCode: typeof code === 'number' ? code : null, stdout, stderr })
        },
      )
    })
  }

  /** `fresh` skips the cache: used right before a spawn, where a stale reading must not decide. */
  async detect(driver: CodingDriver, { fresh = false } = {}): Promise<DetectedCli> {
    // Before the cache: a reading from before the switch says nothing about now.
    if (!this.offers(driver))
      return { state: 'not_supported', version: null, message: turnedOff(driver) }
    const now = (this.options.clock ?? Date.now)()
    const hit = this.cache.get(driver.runtime)
    if (!fresh && hit && now - hit.at < this.options.cacheMs) return hit.value
    const known = fresh ? undefined : this.asking.get(driver.runtime)
    if (known) return known
    const answer = this.read(driver).then((value) => {
      // Not when the switch was used since.
      if (this.asking.get(driver.runtime) === answer) {
        this.cache.set(driver.runtime, { at: now, value })
        this.asking.delete(driver.runtime)
      }
      return value
    })
    this.asking.set(driver.runtime, answer)
    return answer
  }

  private read(driver: CodingDriver): Promise<DetectedCli> {
    if (this.options.disabled)
      return Promise.resolve({
        state: 'not_installed',
        version: null,
        message: this.options.disabled,
      })
    const command = this.command(driver)
    // The same absolute-PATH search the fallback uses, so the file that reports a version is the file that would run.
    const file = this.fake
      ? command.file
      : resolveOnPath(command.file, (this.options.env ?? process.env).PATH)
    const { args } = command
    if (file === null)
      return Promise.resolve({
        state: 'not_installed',
        version: null,
        message: `${driver.label} (${driver.executable}) is not installed or not on PATH.`,
      })
    return new Promise((resolve) => {
      execFile(
        file,
        [...args, '--version'],
        {
          env: this.childEnv(),
          timeout: this.options.probeTimeoutMs ?? (this.fake ? 60_000 : 10_000),
          maxBuffer: 64 * 1024,
          windowsHide: true,
        },
        (error, stdout) => {
          if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT')
            return resolve({
              state: 'not_installed',
              version: null,
              message: `${driver.label} (${driver.executable}) is not installed or not on PATH.`,
            })
          const version = driver.parseVersion(stdout)
          if (error || !version)
            return resolve({
              state: 'not_installed',
              version: null,
              message: `${driver.label} did not report a version (${driver.executable} --version).`,
            })
          resolve(
            isTestedVersion(driver, version)
              ? { state: 'ready', version, message: null }
              : {
                  state: 'untested_version',
                  version,
                  message: `${driver.label} ${version} isn't one of the versions Score was tested with (${driver.testedVersions.join(', ')}). It runs unless Score's check finds it changed something Score relies on.`,
                },
          )
        },
      )
    })
  }

  /** The runtimes a person can pick for a new agent: a turned-off one isn't listed. */
  async info(): Promise<CodingRuntimeInfo[]> {
    const offered = Object.values(DRIVERS).filter((driver) => this.offers(driver))
    return Promise.all(
      offered.map(async (driver) => {
        const detected = await this.detect(driver)
        return {
          runtime: driver.runtime,
          label: driver.label,
          state: detected.state,
          version: detected.version,
          testedVersions: [...driver.testedVersions],
          quota: driver.quota,
          message: detected.message,
          unverifiedPermissions: (['read-only', 'workspace-write', 'full'] as const).filter(
            (level) => !this.verifiedPermissions(driver).includes(level),
          ),
          warning: driver.warning,
        }
      }),
    )
  }
}

export const turnedOff = ({ runtime, label }: CodingDriver): string =>
  isSwitched(runtime)
    ? `${label} is turned off. You can turn it on in Settings › Connections.`
    : `${label} is turned off in this version of Score.`

/**
 * The locator for a server mode. Fake mode never executes a real CLI, whatever the environment says: it uses the
 * fake script when `SCORE_CODING_FAKE_CLI` names one, and otherwise coding agents are unavailable. Under test the
 * override is honoured in any mode, and without one a live server starts none either (RT.CC-5); a real server ignores it.
 */
export function locatorForMode(
  mode: 'live' | 'fake',
  env: NodeJS.ProcessEnv,
  switchedOn: NonNullable<CliLocatorOptions['switchedOn']> = () => false,
): CliLocator {
  const offers = { offered: OFFERED_CODING_RUNTIMES, switchedOn }
  const fakeCli = env.SCORE_CODING_FAKE_CLI
  if (fakeCli && (mode === 'fake' || env.NODE_ENV === 'test'))
    return new CliLocator({ fakeCli, ...offers })
  if (mode === 'fake' || env.NODE_ENV === 'test')
    return new CliLocator({
      ...offers,
      disabled: `Coding agents need a real CLI, which ${mode === 'fake' ? 'fake mode' : 'a test'} never starts.`,
    })
  return new CliLocator(offers)
}
