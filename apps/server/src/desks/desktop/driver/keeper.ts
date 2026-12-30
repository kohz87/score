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

export type DriverState =
  | { state: 'not_set_up' | 'ready'; reason: null; got: number }
  | { state: 'downloading'; reason: null; got: number }
  | { state: 'failed'; reason: string; got: number }

export interface DriverKeeper {
  now(): DriverState
  /** Why no desktop can start because of it, as a sentence; null: it is there. */
  problem(): string | null
  /** Only for a route that a person pressed. While it is on its way, or there, a second press changes nothing. */
  fetch(): void
  /** Also stops what is on its way. */
  remove(): Promise<void>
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

const MB = 1024 * 1024
const UNPACKED_MAX = 100 * MB
const TIMES = { connectMs: 15_000, firstByteMs: 30_000, idleMs: 30_000 }
const TOTAL_MS = 20 * 60_000
const DOWNLOADING = 'Score is still getting the program that operates the Linux desktop.'
const CHANGED =
  'The program that operates the Linux desktop isn’t as it was when Score got it, so Score removed it. Get it again.'
const NOTHING_KEPT = 'Nothing of it was kept.'
const WRONG = `What came isn’t the file that Score knows. ${NOTHING_KEPT}`

/** Its message is for the person. */
class Failed extends Error {}

function sentenceOf(error: unknown): string | null {
  if (error instanceof Failed) return error.message
  if (error instanceof BadArchive) return WRONG
  if (error instanceof PinnedError) {
    if (error.code === 'too_large') return WRONG
    if (error.code === 'timeout')
      return `GitHub took too long to answer. ${NOTHING_KEPT} Try again.`
    return error.sent
      ? `The connection to GitHub broke. ${NOTHING_KEPT} Try again.`
      : 'Score couldn’t reach GitHub. Look at this computer’s connection, then try again.'
  }
  const code = (error as NodeJS.ErrnoException | null)?.code
  if (code === 'ENOSPC' || code === 'EDQUOT') return `The disk is full. ${NOTHING_KEPT}`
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
  let state: DriverState = { state: 'not_set_up', reason: null, got: 0 }
  let going: { stop: AbortController; done: Promise<void> } | null = null
  let closed = false
  let removing = false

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
        throw new Failed('GitHub sent Score to an address it doesn’t know, so it got nothing.')
      answer = await from(pin.leadsTo, to.pathname + to.search)
    }
    if (answer.status !== 200) {
      await answer.body.cancel()
      throw new Failed(`GitHub didn’t give the file (${answer.status}). Try again later.`)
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
    if (!fits) throw new Failed('There is no such program for this kind of computer.')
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
      if (signal.aborted) state = { state: 'not_set_up', reason: null, got: 0 }
      else {
        const reason = sentenceOf(error)
        if (reason === null) onError(error)
        state = { state: 'failed', reason: reason ?? `Score couldn’t store the program. ${NOTHING_KEPT}`, got: 0 } // prettier-ignore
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
    state.state === 'ready' ? null : state.state === 'downloading' ? DOWNLOADING : (state.reason ?? NO_DRIVER) // prettier-ignore
  return {
    now: () => state,
    problem,
    fetch() {
      if (closed || removing || going || state.state === 'ready') return
      const abort = new AbortController()
      state = { state: 'downloading', reason: null, got: 0 }
      going = { stop: abort, done: Promise.resolve() }
      going.done = run(abort.signal)
    },
    async remove() {
      removing = true
      try {
        await stop()
        await rm(file, { force: true })
        state = { state: 'not_set_up', reason: null, got: 0 }
      } finally {
        removing = false
      }
    },
    async give(to) {
      const why = problem()
      if (why !== null) throw new DeskError(why)
      const copy = join(to, 'driver')
      try {
        await copyFile(file, copy, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
        // The copy is what is compared and what is started: nobody but Score writes there, and the box sees it read-only.
        if ((await sumOf(copy)) === pin.file.sha256) {
          await chmod(copy, 0o500)
          return copy
        }
      } catch (error) {
        await rm(copy, { force: true })
        const code = (error as NodeJS.ErrnoException).code
        if (code !== 'ENOENT')
          throw new DeskError(sentenceOf(error) ?? 'The desktop couldn’t be started.')
      }
      await rm(copy, { force: true })
      await rm(file, { force: true })
      state = { state: 'failed', reason: CHANGED, got: 0 }
      throw new DeskError(CHANGED)
    },
    async close() {
      closed = true
      await stop()
    },
  }
}
