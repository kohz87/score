import type { ChatgptSearchState } from '@score/contract'
import type { ProgramAnswer, ProgramSearch } from '../../../domain/web-search/program.ts'
import type { CliLocator } from '../cli.ts'
import { DRIVERS } from '../drivers.ts'
import { spawnCli, type CliOutcome } from '../process.ts'
import { limitsOf, searchArgs, searchPrompt, type Limits } from './launch.ts'
import { newSearchFolder, removeSearchFolder, sweepSearchFolders } from './folders.ts'
import { SearchPlaces } from './places.ts'
import { LogWatch } from './log-watch.ts'
import { problemIn, refusesScoresSettings, SearchReader } from './reader.ts'

export const CODEX_SEARCH_LIMITS = { atOnce: 2, maxMs: 90_000, stateMs: 60_000 }

export interface CodexSearchOptions {
  locator: CliLocator
  home: string
  /** Why Score starts nothing, or null. */
  frozen?: (() => string | null) | undefined
  graceMs?: number | undefined
  spawn?: typeof spawnCli
  limits?: Partial<typeof CODEX_SEARCH_LIMITS>
  clock?: () => number
}

interface Look {
  state: ChatgptSearchState
  off: readonly string[]
}

/**
 * Codex as a search of the web on the person's ChatGPT plan (RT.R3-30), for agents that Score runs itself. It is no agent: it
 * has no room, no run and no folder that stays. It is started like every coding program and is told nothing of a chat but
 * the search words.
 */
export class CodexSearch implements ProgramSearch {
  readonly #places: SearchPlaces
  readonly #closed = new AbortController()
  readonly #running = new Set<Promise<unknown>>()
  readonly #limits: typeof CODEX_SEARCH_LIMITS
  readonly #clock: () => number
  readonly #driver = DRIVERS.codex
  #last: { at: number; look: Look } | null = null
  #looking: Promise<Look> | null = null
  /** The version that didn't know a setting it is limited with. */
  #refused: string | null = null
  /** What a version can be held to never changes. */
  #limitsOf: { version: string; limits: Limits } | null = null

  constructor(private readonly options: CodexSearchOptions) {
    this.#limits = { ...CODEX_SEARCH_LIMITS, ...options.limits }
    this.#places = new SearchPlaces(this.#limits.atOnce)
    this.#clock = options.clock ?? Date.now
  }

  async state(fresh = false): Promise<ChatgptSearchState> {
    return (await this.#look(fresh)).state
  }

  /** Only a good answer is kept: whoever just signed in shouldn't have to wait for it. */
  #look(fresh: boolean): Promise<Look> {
    if (this.options.frozen?.() || this.#closed.signal.aborted)
      return Promise.resolve({ state: 'unknown', off: [] })
    const known = this.#last
    if (known && !fresh && this.#clock() - known.at < this.#limits.stateMs)
      return Promise.resolve(known.look)
    return (this.#looking ??= this.#read()
      .then((look) => {
        this.#last = look.state === 'ready' ? { at: this.#clock(), look } : null
        return look
      })
      .finally(() => (this.#looking = null)))
  }

  async #read(): Promise<Look> {
    const { locator } = this.options
    const not = (state: ChatgptSearchState): Look => ({ state, off: [] })
    const { version, state } = await locator.detect(this.#driver, { fresh: true })
    if (version === null || state === 'not_installed' || state === 'not_supported')
      return not('not_installed')
    if (!locator.nativeCommand(this.#driver).ok) return not('cant_limit')
    if (this.#refused === version) return not('cant_limit')
    if (this.#limitsOf?.version !== version) {
      const limits = await limitsOf(version, (args) => locator.help(this.#driver, args))
      this.#limitsOf = { version, limits }
    }
    const { limits } = this.#limitsOf
    if (!limits.ok) {
      // It may only have been too slow to say.
      if (limits.why === 'cant_limit') this.#limitsOf = null
      return not(limits.why)
    }
    const account = await locator.codexAccount(this.#closed.signal)
    if (account === 'other') return not('other_sign_in')
    return account === 'chatgpt' ? { state: 'ready', off: limits.off } : not(account)
  }

  search(words: string, signal: AbortSignal): Promise<ProgramAnswer> {
    const work = this.#search(words, AbortSignal.any([signal, this.#closed.signal]))
    const ended = work.then(
      () => undefined,
      () => undefined,
    )
    this.#running.add(ended)
    void ended.then(() => this.#running.delete(ended))
    return work
  }

  async #search(words: string, halt: AbortSignal): Promise<ProgramAnswer> {
    await this.#places.take(halt)
    let left: number | null = null
    try {
      // The program may have been replaced since the last look, and another one could do more than search.
      const { state, off } = await this.#look(true)
      halt.throwIfAborted()
      if (state !== 'ready') return { problem: state, tokens: null }
      const command = this.options.locator.nativeCommand(this.#driver)
      if (!command.ok) return { problem: 'cant_limit', tokens: null }
      const folder = await newSearchFolder(this.options.home).catch(() => null)
      if (folder === null) return { problem: 'failed', tokens: null }
      try {
        halt.throwIfAborted()
        const { outcome, reader, pid } = await this.#run(command, folder, off, words, halt)
        if (!outcome.groupGone) left = pid ?? null
        halt.throwIfAborted()
        const answer = answerOf(outcome, reader)
        if (answer.problem !== null) this.#last = null
        if (reader.silent && refusesScoresSettings(outcome.stderr))
          this.#refused = this.#limitsOf?.version ?? null
        return answer
      } finally {
        await removeSearchFolder(folder)
      }
    } finally {
      this.#places.free(left)
    }
  }

  async #run(
    command: { file: string; args: string[] },
    folder: string,
    off: readonly string[],
    words: string,
    halt: AbortSignal,
  ): Promise<{ outcome: CliOutcome; reader: SearchReader; pid: number | undefined }> {
    const reader = new SearchReader()
    const log = new LogWatch(() => {
      reader.refuse()
      run.stop('user')
    })
    const { graceMs } = this.options
    const run = (this.options.spawn ?? spawnCli)({
      file: command.file,
      args: [...command.args, ...searchArgs(folder, off)],
      cwd: folder,
      env: this.options.locator.childEnv(),
      stdin: searchPrompt(words),
      parser: {
        stats: { unknown: 0, malformed: 0 },
        parse: (line) => {
          if (!reader.push(line)) run.stop('user')
          return []
        },
      },
      onStderr: (piece) => log.push(piece),
      onEvent: () => Promise.resolve(),
      maxMs: this.#limits.maxMs,
      ...(graceMs === undefined ? {} : { graceMs }),
    })
    const stop = () => run.stop(this.#closed.signal.aborted ? 'shutdown' : 'user')
    halt.addEventListener('abort', stop, { once: true })
    try {
      const outcome = await run.done
      log.end()
      return { outcome, reader, pid: run.pid }
    } finally {
      halt.removeEventListener('abort', stop)
    }
  }

  /** What a crash left behind goes. Nothing of this Score runs yet. */
  recover(): void {
    if (!this.options.frozen?.()) sweepSearchFolders(this.options.home)
  }

  /** Score stops: nothing starts any more, and what runs has ended when this returns. */
  async close(): Promise<void> {
    this.#closed.abort(new Error('Score is shutting down'))
    await Promise.all(this.#running)
    await this.#looking?.catch(() => undefined)
  }
}

/** Good only when the program ended well, said everything, and said that its turn was over. */
function answerOf(outcome: CliOutcome, reader: SearchReader): ProgramAnswer {
  const { tokens, summary, pages } = reader
  if (reader.problem !== null) return { problem: reader.problem, tokens }
  if (outcome.stopped === 'timeout') return { problem: 'timeout', tokens }
  const well =
    outcome.exitCode === 0 &&
    outcome.spawnError === null &&
    outcome.stopped === null &&
    outcome.streamComplete
  if (!well || summary === null) return { problem: problemIn(outcome.stderr) ?? 'failed', tokens }
  return { problem: null, pages, summary, tokens }
}
