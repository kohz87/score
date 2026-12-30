import { createHash, randomUUID } from 'node:crypto'
import { constants, createReadStream, lstatSync, readdirSync, rmSync } from 'node:fs'
import { chmod, copyFile, mkdir, open, rename, rm, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { createGunzip } from 'node:zlib'
import { pinnedRequest, type PinnedDeps, type PinnedResponse } from '../../../net/pinned-client.ts'
import { PinnedError } from '../../../net/pinned-error.ts'
import { NO_DRIVER } from '../../box/desktop.ts'
import { DeskError } from '../../types.ts'
import { DRIVER_PIN, type DriverPin } from './pin.ts'
import { BadArchive, takeFile } from './take-file.ts'

// Gets the program that operates a Linux desktop, once a person has pressed for it, and never by itself (decision 264). It is compared
// before anything is unpacked, and again at each start, in the copy that the box then sees.

/** `short`: the reason in a few words, for a row. */
export type DriverState =
  | { state: 'not_set_up' | 'ready'; reason: null; got: number }
  | { state: 'downloading'; reason: null; got: number }
  | { state: 'failed'; reason: string; short: string; got: number }

export interface DriverKeeper {
  now(): DriverState
  /** Why no desktop can start because of it, as a sentence; null: it is there. */
  problem(): string | null
  /** Only for a route that a person pressed. While it is on its way, or there, a second press changes nothing. */
  fetch(): void
  /** Also stops what is on its way. From the call on no desktop starts; then `off` turns off what uses it, and only after that it is deleted. */
  remove(off?: () => Promise<void>): Promise<void>
  /** Puts a copy into this folder, compares it and says its path. Throws `DeskError`. */
  give(folder: string): Promise<string>
  close(): Promise<void>
}

export interface DriverDeps {
  /** Score's home. */
  home: string
  /** What nobody expects. For the log. */
  onError(error: unknown): void
  /** Tests: a made-up one, its network, another kind of computer, and a disk. */
  pin?: DriverPin
  net?: PinnedDeps
  fits?: boolean
  write?(file: Pick<FileHandle, 'writeFile'>, piece: Uint8Array): Promise<void>
}

const NONE: DriverState = { state: 'not_set_up', reason: null, got: 0 }
const MB = 1024 * 1024
const UNPACKED_MAX = 100 * MB
const TIMES = { connectMs: 15_000, firstByteMs: 30_000, idleMs: 30_000 }
const TOTAL_MS = 20 * 60_000
const DOWNLOADING = 'Score is still getting the program that operates the Linux desktop.'

/** Both parts are for the person: what happened, and what that means. */
interface Why {
  short: string
  reason: string
}
const because = (short: string, then = 'Try again.'): Why => ({
  short,
  reason: `${short} Nothing was set up. ${then}`,
})
const CHANGED: Why = {
  short: 'It isn’t as it was when Score got it.',
  reason:
    'The program that operates the Linux desktop isn’t as it was when Score got it, so Score deleted it. Set it up again.',
}
const WRONG: Why = {
  short: 'The file isn’t the one Score expects.',
  reason:
    'The file isn’t the one Score expects, so Score deleted it. Nothing was set up. Trying again does no harm.',
}
const FULL = because('The disk is full.', 'Make some room, then try again.')

class Failed extends Error {
  readonly why: Why
  constructor(why: Why) {
    super(why.short)
    this.why = why
  }
}

function whyOf(error: unknown): Why | null {
  if (error instanceof Failed) return error.why
  if (error instanceof BadArchive) return WRONG
  if (error instanceof PinnedError) {
    if (error.code === 'too_large') return WRONG
    if (error.code === 'timeout') return because('GitHub took too long to answer.')
    return error.sent
      ? because('The connection to GitHub broke.')
      : because('This computer couldn’t reach GitHub.', 'Check its connection, then try again.')
  }
  const code = (error as NodeJS.ErrnoException | null)?.code
  if (code === 'ENOSPC' || code === 'EDQUOT') return FULL
  if (code?.startsWith('Z_')) return WRONG
  return null
}

const sumOf = async (path: string): Promise<string> => {
  const hash = createHash('sha256')
  for await (const piece of createReadStream(path)) hash.update(piece as Buffer)
  return hash.digest('hex')
}

export function createDriverKeeper(deps: DriverDeps): DriverKeeper {
  const { pin = DRIVER_PIN, onError, write = (file, piece) => file.writeFile(piece) } = deps
  const { fits = process.platform === 'linux' && process.arch === 'x64' } = deps
  const folder = join(deps.home, 'desktop-driver')
  const name = `driver-${pin.version}`
  const file = join(folder, name)
  let state: DriverState = NONE
  let going: { stop: AbortController; done: Promise<void> } | null = null
  let closed = false
  /** How many removals are under way. */
  let removing = 0

  /** What a stop of Score left half done goes, and so does another version. */
  function look(): void {
    let names: string[]
    try {
      names = readdirSync(folder)
    } catch {
      return
    }
    for (const one of names)
      if (one !== name) rmSync(join(folder, one), { recursive: true, force: true })
    const found = lstatSync(file, { throwIfNoEntry: false })
    if (!found) return
    if (found.isFile() && found.size === pin.file.bytes)
      state = { state: 'ready', reason: null, got: pin.archive.bytes }
    else rmSync(file, { recursive: true, force: true })
  }

  async function ask(signal: AbortSignal): Promise<PinnedResponse> {
    const from = (origin: string, path: string) =>
      pinnedRequest(
        { allow: 'public', origin, maxBytes: pin.archive.bytes, ...TIMES, totalMs: TOTAL_MS },
        { method: 'GET', path, headers: { accept: 'application/octet-stream' } },
        signal,
        deps.net,
      )
    const first = await from(pin.origin, pin.path)
    let answer = first
    if (first.status === 302) {
      await first.body.cancel()
      const to = URL.parse(first.headers.get('location') ?? '')
      if (to?.origin !== pin.leadsTo || to.username || to.password)
        throw new Failed(
          because('GitHub sent Score to an address it doesn’t know.', 'Try again later.'),
        )
      answer = await from(pin.leadsTo, to.pathname + to.search)
    }
    if (answer.status !== 200) {
      await answer.body.cancel()
      throw new Failed(
        because(`GitHub didn’t give the file (${answer.status}).`, 'Try again later.'),
      )
    }
    return answer
  }

  async function saved(path: string, work: (file: FileHandle) => Promise<void>): Promise<void> {
    // Never through a link, and never over something.
    const made = await open(path, 'wx', 0o600)
    try {
      await work(made)
      await made.sync()
    } finally {
      await made.close()
    }
  }

  async function get(signal: AbortSignal): Promise<void> {
    if (!fits)
      throw new Failed(
        because('There is no such program for this kind of computer.', 'Trying again won’t help.'),
      )
    await mkdir(folder, { recursive: true, mode: 0o700 })
    const part = (what: string) => join(folder, `${what}-${randomUUID()}.part`)
    const [archive, taken] = [part('archive'), part('driver')]
    try {
      const hash = createHash('sha256')
      let got = 0
      const { body } = await ask(signal)
      await saved(archive, async (made) => {
        for await (const piece of body) {
          await write(made, piece)
          hash.update(piece)
          got += piece.byteLength
          state = { state: 'downloading', reason: null, got }
        }
      })
      if (got !== pin.archive.bytes || hash.digest('hex') !== pin.archive.sha256)
        throw new Failed(WRONG)
      signal.throwIfAborted()
      await saved(taken, async (made) => {
        const unpacked = createGunzip()
        const pieces = createReadStream(archive).on('error', (error) => unpacked.destroy(error))
        try {
          await takeFile(pieces.pipe(unpacked), pin.file, UNPACKED_MAX, (piece) => write(made, piece)) // prettier-ignore
        } finally {
          pieces.destroy()
        }
      })
      if ((await sumOf(taken)) !== pin.file.sha256) throw new Failed(WRONG)
      await chmod(taken, 0o500)
      signal.throwIfAborted()
      await rename(taken, file)
    } finally {
      await rm(archive, { force: true })
      await rm(taken, { force: true })
    }
  }

  async function run(signal: AbortSignal): Promise<void> {
    try {
      await get(signal)
      state = { state: 'ready', reason: null, got: pin.archive.bytes }
    } catch (error) {
      if (signal.aborted) state = NONE
      else {
        const why = whyOf(error)
        if (why === null) onError(error)
        state = {
          state: 'failed',
          ...(why ?? because('Score couldn’t store the program.')),
          got: 0,
        }
      }
    }
    going = null
  }
  async function stop(): Promise<void> {
    going?.stop.abort()
    await going?.done
  }

  look()
  const problem = () =>
    removing > 0 ? NO_DRIVER : state.state === 'ready' ? null : state.state === 'downloading' ? DOWNLOADING : (state.reason ?? NO_DRIVER) // prettier-ignore
  return {
    now: () => (removing > 0 ? NONE : state),
    problem,
    fetch() {
      if (closed || removing || going || state.state === 'ready') return
      const abort = new AbortController()
      state = { state: 'downloading', reason: null, got: 0 }
      going = { stop: abort, done: Promise.resolve() }
      going.done = run(abort.signal)
    },
    async remove(off) {
      removing += 1
      try {
        await stop()
        await off?.()
        await rm(file, { force: true })
        state = NONE
      } finally {
        removing -= 1
      }
    },
    async give(to) {
      const why = problem()
      if (why !== null) throw new DeskError(why)
      const copy = join(to, 'driver')
      const before = state
      /** A person removed it while it was copied: then nothing is wrong with it. */
      const removed = () => removing > 0 || state !== before
      try {
        await copyFile(file, copy, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
        // The copy is what is compared and what is started: nobody but Score writes there, and the box sees it read-only.
        if ((await sumOf(copy)) === pin.file.sha256) {
          await chmod(copy, 0o500)
          if (!removed()) return copy
        }
      } catch (error) {
        await rm(copy, { force: true })
        const code = (error as NodeJS.ErrnoException).code
        if (code !== 'ENOENT' && !removed())
          throw new DeskError(whyOf(error)?.short ?? 'The desktop couldn’t be started.')
      }
      await rm(copy, { force: true })
      if (removed()) throw new DeskError(problem() ?? NO_DRIVER)
      await rm(file, { force: true })
      state = { state: 'failed', ...CHANGED, got: 0 }
      throw new DeskError(CHANGED.reason)
    },
    async close() {
      closed = true
      await stop()
    },
  }
}
