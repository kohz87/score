import { randomUUID } from 'node:crypto'
import type {
  CodingRuntime,
  CodingSignedIn,
  CodingSignIn as CodingSignInView,
  CodingSignInOutcome,
  PersonalCodingRuntime,
} from '@score/contract'
import { HttpError } from '../../errors.ts'
import type { CliLocator } from './cli.ts'
import { deviceFailure, DevicePromptReader, type DevicePrompt } from './codex-login-output.ts'
import { DRIVERS } from './drivers.ts'
import { kernelGroupExists } from './proc.ts'
import { spawnCli, type CliOutcome, type CliRun } from './process.ts'

export const SIGN_IN_LIMITS = {
  /** From the start to the code. */
  promptMs: 60_000,
  /** The whole sign-in. Codex ends its own after 15 minutes. */
  totalMs: 16 * 60_000,
  /** How long a status is reused. */
  statusMs: 60_000,
  /** How long a window opened later still hears how the last sign-in ended. */
  endedMs: 10 * 60_000,
}

interface Live {
  id: string
  process: CliRun | null
  prompt: (DevicePrompt & { until: number | null }) | null
  /** Why Score is ending it, when it is. */
  ending: 'cancelled' | 'expired' | 'unrecognised' | null
  /** The program has ended; Score is asking what came of it. */
  over: boolean
  done: Promise<void>
}

export interface CodingSignInOptions {
  locator: CliLocator
  spawn?: typeof spawnCli
  limits?: Partial<typeof SIGN_IN_LIMITS>
  graceMs?: number
  clock?: () => number
}

/**
 * Whether each coding program is signed in, asked at most once a minute, and Codex's own sign-in with ChatGPT, started and
 * watched by Score (RT.CX-1): one at a time, in memory only. The address and the code are never logged, stored or published;
 * they leave through `view()`, which one guarded route asks for. What the program prints besides is dropped here.
 */
export class CodingSignIn {
  #live: Live | null = null
  #last: { id: string; outcome: CodingSignInOutcome; at: number } | null = null
  #opening: Promise<void> | null = null
  readonly #status = new Map<CodingRuntime, { at: number; value: CodingSignedIn }>()
  readonly #reading = new Map<CodingRuntime, Promise<CodingSignedIn>>()
  /** A process group nobody could end. Nothing new starts while it lives. */
  #held: number | null = null
  readonly #closed = new AbortController()
  readonly #limits: typeof SIGN_IN_LIMITS
  readonly #clock: () => number
  readonly #driver = DRIVERS.codex

  constructor(private readonly options: CodingSignInOptions) {
    this.#limits = { ...SIGN_IN_LIMITS, ...options.limits }
    this.#clock = options.clock ?? Date.now
  }

  /** While Codex's sign-in runs it isn't asked: its answer would be out of date at once. */
  async view(fresh = false): Promise<CodingSignInView> {
    const status = this.#live
      ? (this.#status.get(this.#driver.runtime)?.value ?? 'unknown')
      : await this.#read(fresh)
    return { status, run: this.#run() }
  }

  /** The program's own word, for one the person signs in to in a terminal. A fresh look finds one installed since, too. */
  async statusOf(runtime: PersonalCodingRuntime, fresh = false): Promise<CodingSignInView> {
    const driver = DRIVERS[runtime]
    if (fresh) await this.options.locator.detect(driver, { fresh })
    return { status: await this.#read(fresh, driver), run: null }
  }

  #run(): CodingSignInView['run'] {
    const live = this.#live
    if (live) {
      const { id, prompt } = live
      if (live.ending || live.over) return { id, state: 'ending' }
      if (!prompt) return { id, state: 'starting' }
      const { address, code, until } = prompt
      const secondsLeft =
        until === null ? null : Math.max(0, Math.floor((until - this.#clock()) / 1000))
      return { id, state: 'waiting', address, code, secondsLeft }
    }
    const last = this.#last
    return last && this.#clock() - last.at < this.#limits.endedMs
      ? { id: last.id, state: 'ended', outcome: last.outcome }
      : null
  }

  /** The question itself is kept while it is on its way, so two windows ask it once. */
  #read(fresh: boolean, driver = this.#driver): Promise<CodingSignedIn> {
    const { runtime } = driver
    const asked = this.#reading.get(runtime)
    if (asked) return asked
    const known = this.#status.get(runtime)
    if (known && !fresh && this.#clock() - known.at < this.#limits.statusMs)
      return Promise.resolve(known.value)
    const reading = this.options.locator
      .signedIn(driver, this.#closed.signal)
      .then((value) => {
        this.#status.set(runtime, { at: this.#clock(), value })
        return value
      })
      .finally(() => this.#reading.delete(runtime))
    this.#reading.set(runtime, reading)
    return reading
  }

  /** Starts a sign-in, or finds the one that runs. */
  async start(): Promise<void> {
    this.#assertOpen()
    if (this.#live) return
    await (this.#opening ??= this.#open().finally(() => (this.#opening = null)))
  }

  #assertOpen(): void {
    if (this.#closed.signal.aborted)
      throw new HttpError(503, 'shutting_down', 'Score is shutting down. Try again in a moment.')
  }

  async #open(): Promise<void> {
    const { locator } = this.options
    const cli = await locator.detect(this.#driver, { fresh: true })
    if (cli.state === 'not_installed' || cli.state === 'not_supported')
      throw new HttpError(422, 'cli_not_installed', cli.message ?? 'Codex isn’t available.')
    // Codex signs out before it signs in, so a sign-in that is then cancelled would cost the login that was there.
    if ((await this.#read(true)) === 'signed_in')
      throw new HttpError(409, 'conflict', 'Codex is signed in already.')
    this.#assertOpen()
    if (this.#held !== null && kernelGroupExists(this.#held) !== 'none')
      throw new HttpError(
        409,
        'conflict',
        'An earlier sign-in is still running and Score couldn’t stop it. Restart Score, then try again.',
      )
    this.#held = null
    // The program itself, never a launcher in front of it: only that is sure to end when Score does.
    const command = locator.nativeCommand(this.#driver)
    if (!command.ok)
      throw new HttpError(
        422,
        'cli_not_installed',
        'Score can’t start this Codex itself. Sign in with codex login in a terminal.',
      )
    const live: Live = {
      id: randomUUID(),
      process: null,
      prompt: null,
      ending: null,
      over: false,
      done: Promise.resolve(),
    }
    this.#live = live
    this.#last = null
    live.done = this.#watch(live, command)
  }

  async #watch(live: Live, command: { file: string; args: string[] }): Promise<void> {
    const reader = new DevicePromptReader()
    const latest = this.#clock() + this.#limits.totalMs
    let ended: CliOutcome | null = null
    const slow = setTimeout(() => this.#end(live, 'unrecognised'), this.#limits.promptMs)
    const late = setTimeout(() => this.#end(live, 'expired'), this.#limits.totalMs)
    try {
      live.process = (this.options.spawn ?? spawnCli)({
        file: command.file,
        args: [...command.args, 'login', '--device-auth'],
        cwd: process.cwd(),
        env: this.options.locator.childEnv(),
        stdin: '',
        parser: {
          stats: { unknown: 0, malformed: 0 },
          parse: (line) => {
            if (live.prompt || live.ending) return []
            const prompt = reader.push(line)
            if (prompt === 'unknown') this.#end(live, 'unrecognised')
            else if (prompt) {
              clearTimeout(slow)
              const { minutes } = prompt
              const until = minutes === null ? null : this.#clock() + minutes * 60_000
              live.prompt = { ...prompt, until: until === null ? null : Math.min(until, latest) }
            }
            return []
          },
        },
        onEvent: () => Promise.resolve(),
        maxMs: this.#limits.totalMs + 60_000,
        ...(this.options.graceMs === undefined ? {} : { graceMs: this.options.graceMs }),
      })
      ended = await live.process.done
      if (!ended.groupGone) this.#held = live.process.pid ?? null
    } catch {
      // It never ran, or its end is unknown: `failed` below. The error may quote the program, so it isn't passed on.
    } finally {
      clearTimeout(slow)
      clearTimeout(late)
      const prompted = live.prompt !== null
      // From here on nobody can be shown an old code.
      live.prompt = null
      live.over = true
      const why = live.ending ?? whyEnded(ended, prompted)
      // The program is asked every time: a Cancel can come just after the sign-in went through.
      const status = await this.#read(true).catch(() => 'unknown' as const)
      const signedIn = status === 'signed_in' ? 'signed_in' : 'unconfirmed'
      const outcome = ended?.exitCode === 0 ? signedIn : why
      this.#last = { id: live.id, outcome, at: this.#clock() }
      this.#live = null
    }
  }

  #end(live: Live, why: NonNullable<Live['ending']>): void {
    if (live.over) return
    live.ending ??= why
    live.process?.stop('user')
  }

  /** Ends this sign-in and no other: a window that is behind can't end a newer one. */
  cancel(id: string): void {
    if (this.#live?.id === id) this.#end(this.#live, 'cancelled')
  }

  /** Score stops: nothing starts any more, and what runs has ended when this returns. */
  async close(): Promise<void> {
    this.#closed.abort()
    await this.#opening?.catch(() => undefined)
    if (this.#live) {
      this.#live.ending ??= 'cancelled'
      this.#live.process?.stop('shutdown')
      await this.#live.done
    }
    await Promise.allSettled(this.#reading.values())
  }
}

function whyEnded(ended: CliOutcome | null, prompted: boolean): CodingSignInOutcome {
  if (ended === null || ended.spawnError !== null) return 'failed'
  if (ended.stopped === 'output_limit') return 'unrecognised'
  const why = deviceFailure(ended.stderr)
  return why === 'expired' && !prompted ? 'failed' : why
}
