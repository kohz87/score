import { randomUUID } from 'node:crypto'
import { mkdir, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import type { CodeAsk, GitRemoteRequest } from '@score/contract'
import type { ScoreDb } from '../../db/index.ts'
import { HttpError } from '../../errors.ts'
import { escapeUnseen } from '../../runtimes/score/tools/card.ts'
import type { Clock } from '../../runtimes/score/types.ts'
import type { AskStart, CodeAsks, StoredAsk } from '../asks.ts'
import type { CodeChanged } from '../changed.ts'
import { isClosed, type CodeFolders } from '../folders.ts'
import { TRANSFER_MAX_BYTES, type GitFolder } from '../git/git-run.ts'
import { isBranch } from '../git/refs.ts'
import type { GitTransfer } from '../git/transfer.ts'
import { checkAddress, type AddressCheck } from './address.ts'
import { BUNDLE_REF, openCleanCopy, type CleanCopy, type Way } from './clean-copy.ts'
import { fetchProblem, pushResult, type Result } from './how-it-ended.ts'
import { confirmAddress, isNewAddress } from './known-addresses.ts'
import { inCopyOf, noteCopy } from './old-copies.ts'
import type { RemoteGit } from './remote-git.ts'

// Push and pull (RT.U4-5). A press makes a question and touches no network. Only the person's "Allow" does, and then with what
// the card says and with nothing else: the address, the branch and the commit are taken from the stored card, whatever the
// folder has become since.

export interface CodeRemote {
  push(folder: GitFolder, request: GitRemoteRequest): Promise<CodeAsk>
  pull(folder: GitFolder, request: GitRemoteRequest): Promise<CodeAsk>
  /** Files an earlier server left on their way are gone. */
  ready: Promise<void>
  /** Ends what runs. Before the ingest closes. */
  close(): Promise<void>
}

export interface CodeRemoteDeps {
  db: ScoreDb
  /** Score's own folder. */
  home: string
  asks: Pick<CodeAsks, 'openAsk' | 'onAllow' | 'take' | 'finish'>
  folders: Pick<CodeFolders, 'openFolder'>
  transfer: GitTransfer
  git: RemoteGit
  changed: Pick<CodeChanged, 'tell'>
  clock: Clock
  onError(this: void, error: unknown): void
  /** For tests, whose remotes are folders on this disk. The server never sets it (static check). */
  addressesOfTests?: (address: string) => AddressCheck
}

/** What a card doesn't say, for it changes nothing for the person. After a restart every ask is closed, so it isn't stored. */
interface Plan {
  at: number
  /** The remote's name in the folder. */
  remote: string
  /** Of a pull: commits the folder said it has. */
  tips: readonly string[]
}

const TRY_AGAIN_MS = 1000
const PLAN_MS = 60 * 60_000
const conflict = (message: string) => new HttpError(409, 'conflict', message)
const AGAIN =
  'Something here was changed since you were asked, so nothing was done. Press it again.'
const CLOSING = 'Score is being stopped, so nothing new starts.'

export function createCodeRemote(deps: CodeRemoteDeps): CodeRemote {
  const { db, home, asks, folders, transfer, git, changed, clock, onError } = deps
  const check = deps.addressesOfTests ?? checkAddress
  const plans = new Map<string, Plan>()
  const running = new Map<string, { key: string; stop: AbortController; over: Promise<void> }>()
  let closing = false

  const onTheWay = path.join(home, 'code', 'transfer')
  const ready = rm(onTheWay, { recursive: true, force: true })
  ready.catch(onError)

  /** One use of a clean copy at a time. */
  const inCopy = <T>(
    { key, ref }: Pick<GitFolder, 'key' | 'ref'>,
    like: string | null,
    work: (copy: CleanCopy) => Promise<T>,
  ) =>
    inCopyOf(key, async () => {
      noteCopy(db, key, ref)
      return work(await openCleanCopy({ git, home, key, like }))
    })
  async function withFile<T>(work: (file: string) => Promise<T>): Promise<T> {
    await ready
    await mkdir(onTheWay, { recursive: true, mode: 0o700 })
    const file = path.join(onTheWay, `${randomUUID()}.bundle`)
    return work(file).finally(() => rm(file, { force: true }))
  }

  function assertFree(key: string, { branch }: GitRemoteRequest): void {
    if (closing) throw conflict(CLOSING)
    if (!isBranch(branch))
      throw new HttpError(400, 'bad_request', 'Git doesn’t take this name for a branch.')
    // It stands on the card and is what is pushed to, so both have to be the same to the eye.
    if (escapeUnseen(branch) !== branch)
      throw conflict(
        'The name of this branch has characters that can’t be seen, so Code doesn’t push or pull it. Rename the branch first.',
      )
    if ([...running.values()].some((one) => one.key === key))
      throw conflict('A push or pull is still running in this folder. Wait for it, then try again.')
  }
  /** Where Git would go with the folder's address, checked before and after the person's settings had their say. */
  async function addressOf(copy: CleanCopy, written: string, way: Way): Promise<string> {
    const pass = (address: string) => {
      const said = check(address)
      if (!said.ok) throw conflict(said.reason)
    }
    pass(written)
    const address = await copy.resolve(written, way)
    pass(address)
    if (!(await copy.goesTo(address, way))) throw conflict(SENT_ON)
    return address
  }
  /** Whether a Pull gets its commits from there too, for the person's settings can send a push elsewhere. */
  const pullsFrom = (copy: CleanCopy, written: string, address: string): Promise<boolean> =>
    copy.resolve(written, 'pull').then(
      (from) => from === address,
      () => false,
    )

  function plan(id: string, made: Omit<Plan, 'at'>): void {
    const now = clock.now()
    for (const [old, { at }] of plans) if (at < now - PLAN_MS) plans.delete(old)
    plans.set(id, { ...made, at: now })
  }

  /** What "Allow" stores and starts. */
  const onAllow = <K extends 'push' | 'pull'>(
    kind: K,
    work: (
      ask: Extract<StoredAsk, { kind: K }>,
      plan: Plan,
      folder: GitFolder,
      signal: AbortSignal,
    ) => Promise<Result>,
  ) =>
    asks.onAllow(kind, async (ask): Promise<AskStart> => {
      const { ref, key } = { ref: ask.folder, key: ask.key }
      const folder = await folders.openFolder(ref)
      if (isClosed(folder)) throw new HttpError(folder.status, folder.code, folder.reason)
      if (folder.key !== key)
        throw conflict('This is another folder now than the one you were asked about.')
      const reason = folder.git.reason ?? folder.box.reason
      if (reason !== null) throw conflict(reason)
      const made = plans.get(ask.id)
      if (!made) throw conflict(AGAIN)
      const { address } = ask.card as { address: string }
      return {
        store(sqlite, at) {
          if (closing) throw conflict(CLOSING)
          asks.take(sqlite, ask.id, ask.digest)
          confirmAddress(sqlite, { kind, folder: key, address, at })
          return []
        },
        run() {
          plans.delete(ask.id)
          const stop = new AbortController()
          const at = { ref, root: folder.root, key }
          const mine = ask as Extract<StoredAsk, { kind: K }>
          const over = follow(ask.id, key, () =>
            work(mine, made, at, stop.signal).then(
              async (result) => ({
                ...result,
                text: await transfer.programs.say(at, result.text),
              }),
              (error: unknown) => transfer.programs.saying(at, () => Promise.reject(error)),
            ),
          )
          running.set(ask.id, { key, stop, over })
        },
      }
    })

  /** To its stored end. */
  async function follow(id: string, key: string, work: () => Promise<Result>): Promise<void> {
    try {
      const result = await work().catch((error: unknown): Result => {
        if (error instanceof HttpError)
          return { state: error.code === 'git_unclear' ? 'unknown' : 'failed', text: error.message }
        onError(error)
        return {
          state: 'unknown',
          text: 'Score made a mistake here. Look at the remote and at the folder.',
        }
      })
      for (;;) {
        try {
          await asks.finish(id, result)
          break
        } catch (error) {
          onError(error)
          // The next start says that its end isn't known.
          if (closing) break
          await clock.sleep(TRY_AGAIN_MS, new AbortController().signal)
        }
      }
    } finally {
      running.delete(id)
      changed.tell(key)
    }
  }

  onAllow('push', ({ card }, { remote }, folder, signal) => {
    const { address, branch } = card
    const { id } = card.commits[0]!
    return inCopy(folder, id, async (copy) => {
      if ((await copy.here([id])).length === 0) throw conflict(AGAIN)
      if (!(await copy.goesTo(address, 'push'))) throw conflict(SENT_ON)
      const result = pushResult(await copy.push(address, id, branch, signal), branch)
      if (result.state !== 'ok') return result
      // From here on the push is done, whatever else goes wrong.
      try {
        await copy.noteThere(address, id)
        await transfer.pushed(folder, { id, branch, remote })
        return result
      } catch (error) {
        if (!(error instanceof HttpError)) onError(error)
        return { ...result, text: `${result.text}\nThe folder doesn’t know it yet.` }
      }
    })
  })

  onAllow('pull', ({ card }, { remote, tips }, folder, signal) => {
    const { address, branch } = card
    return inCopy(folder, tips[0] ?? null, async (copy) => {
      if (!(await copy.goesTo(address, 'pull'))) throw conflict(SENT_ON)
      const { end, id } = await copy.fetch(address, branch, signal)
      if (id === null) return fetchProblem(end, branch)
      await copy.noteThere(address, id)
      const without = await copy.here(tips)
      return withFile(async (target) => {
        const packed = await copy.bundle(id, without, target)
        if (packed && (await stat(target)).size > TRANSFER_MAX_BYTES)
          throw conflict('These commits are too large for Code. Pull them in your own terminal.')
        if (signal.aborted) throw conflict(CLOSING)
        const file = packed ? target : null
        const pulled = { id, branch, remote, file, source: BUNDLE_REF }
        const { moved } = await transfer.pull(folder, pulled)
        return {
          state: 'ok',
          text: moved ? `Pulled “${branch}”.` : 'There was nothing new to pull.',
        }
      })
    })
  })

  return {
    ready,
    push: (folder, request) => transfer.programs.saying(folder, () => push(folder, request)),
    pull: (folder, request) => transfer.programs.saying(folder, () => pull(folder, request)),
    async close() {
      closing = true
      for (const { stop } of running.values()) stop.abort()
      await Promise.all([...running.values()].map(({ over }) => over))
    },
  }

  async function push(folder: GitFolder, request: GitRemoteRequest): Promise<CodeAsk> {
    const { key } = folder
    const { branch, head } = request
    assertFree(key, request)
    if (head === null)
      throw conflict('Nothing was committed here yet, so there is nothing to push.')
    return inCopy(folder, head, async (copy) => {
      const { remote, there } = await withFile(async (target) => {
        const known = await copy.known()
        const out = await transfer.pack(folder, { head, branch, known, target })
        if (out.packed) await copy.takeIn(target, branch, head)
        else if ((await copy.here([head])).length === 0)
          throw conflict(
            'Score couldn’t take these commits over, so nothing was pushed. Try again.',
          )
        return out
      })
      const address = await addressOf(copy, remote.address, 'push')
      const unseen = !(await copy.knows(address))
      const pulls = await pullsFrom(copy, remote.address, address)
      const facts = await copy.newCommits(head, address, tooMany({ unseen, pulls, there }))
      const card = {
        ...{ address, addressIsNew: isNewAddress(db, 'push', key, address), branch, ...facts },
        ...{ unseen, pullFirst: unseen && pulls && there },
        ownPrograms: facts.largeFiles && (await transfer.programs.has(folder)),
      }
      return asks.openAsk('push', folder, card, (_, id) => {
        plan(id, { remote: remote.name, tips: [] })
        return []
      })
    })
  }
  async function pull(folder: GitFolder, request: GitRemoteRequest): Promise<CodeAsk> {
    const { key } = folder
    const { branch, head } = request
    assertFree(key, request)
    return inCopy(folder, head, async (copy) => {
      const { remote, tips } = await transfer.aim(folder, { head, branch })
      const address = await addressOf(copy, remote.address, 'pull')
      const card = { address, addressIsNew: isNewAddress(db, 'pull', key, address), branch }
      return asks.openAsk('pull', folder, card, (_, id) => {
        plan(id, { remote: remote.name, tips })
        return []
      })
    })
  }
}

const SENT_ON =
  'Your own Git settings send this address on to another one, and Score can’t say which. Give the folder’s remote its real address.'

/** More commits than a card can show. The person's own terminal is left for where a Pull can't help. */
function tooMany(at: { unseen: boolean; pulls: boolean; there: boolean }): string {
  if (!at.pulls) return 'Push these from your own terminal.'
  if (at.there) return 'Press Pull here once, then Push.'
  return at.unseen
    ? 'Press Pull here once, then Push. If the remote doesn’t have this branch yet, first do that on one it has. Only an empty remote needs its first push from your own terminal.'
    : 'Push these from your own terminal, then press Pull here once.'
}
