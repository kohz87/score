import { createHash } from 'node:crypto'
import path from 'node:path'
import type { CodeAuthor, FolderRef, GoalGit, GoalGitLook, GoalGitSet } from '@score/contract'
import { HttpError } from '../../errors.ts'
import { isClosed, type CodeFolders, type OpenFolder } from '../folders.ts'
import type { GitChoices } from '../../domain/goals/work/place.ts'
import { WorkspaceAccess, type DirHandle } from '../../workspace/workspace-access.ts'
import {
  inTurn,
  type GitAnswer,
  type GitAsk,
  type GitDone,
  type GitFolder,
} from '../git/git-run.ts'
import { refusalOf } from '../git/refusals.ts'
import { personsLists, type ConfigPlaces } from './global-list.ts'
import { LIST, lookAtFolder, type FolderLook, type LookAs, type LookLimits } from './look-folder.ts'
import { createOwnWorks, createTexts, newName, OWN_FAILURE, ownFailure } from './own-work.ts'
import { hasGitName, listStep, putGit } from './put-in-place.ts'
import { repositoryOf } from './repository-of.ts'
import { shownOf } from './shown.ts'

// Git for a folder that has none (decision 258). In a folder that Score made it is set up at once; in the person's own only by
// their press, and then exactly what they were shown is saved. There is no remote, and nothing is ever pushed from here.

export interface GitSetup {
  /** In a folder that Score made it is set up with this question, if it wasn't yet. */
  stateOf(ref: FolderRef): Promise<GoalGit>
  look(ref: FolderRef, choices?: GitChoices): Promise<GoalGitLook>
  /** `choices`: those that `seen` was shown for. */
  setUp(ref: FolderRef, seen: string, choices?: GitChoices): Promise<GoalGitSet>
  /** After Score made a folder. Nobody waits for it; where it fails, the next goal tries again. */
  begin(this: void, ref: FolderRef): void
  close(): Promise<void>
}
export interface GitSetupDeps {
  folders: Pick<CodeFolders, 'openFolder'>
  run(this: void, folder: GitFolder, ask: GitAsk): Promise<GitAnswer>
  /** Whether Score made this folder for an agent or a room. */
  isMade(this: void, root: string, ref: FolderRef): Promise<boolean>
  /** Whose name stands on what the person saves; null: Score's own. */
  author(this: void): CodeAuthor | null
  /** Where the person's own settings of Git are. */
  places: ConfigPlaces
  /** Score's data folder. */
  home: string
  /** The folder that first versions are made in: a box may work there. Made when it isn't there. */
  workPlace(this: void): Promise<string>
  onError(this: void, error: unknown): void
  limits?: LookLimits
}

const TRIES = 3
const MESSAGE = 'First version, saved by Score\n'
const json = (value: unknown) => Buffer.from(JSON.stringify(value))
const conflict = (message: string) => new HttpError(409, 'conflict', message)
const isOpen = ({ state }: GoalGit) => state === 'none' || state === 'empty'
/** Of this very folder: another one with the same files in it is another one. */
const seenOf = (root: string, look: FolderLook, isNew: boolean): string =>
  createHash('sha256')
    .update(JSON.stringify([root, isNew, look]))
    .digest('hex')

export function createGitSetup(deps: GitSetupDeps): GitSetup {
  const { folders, run, places, isMade, onError } = deps
  const underWay = new Set<Promise<unknown>>()
  let closing = false
  const works = createOwnWorks(deps.home, onError)
  const inBackground = (asked: Promise<unknown>) => {
    const work: Promise<unknown> = asked.catch(onError).finally(() => underWay.delete(work))
    underWay.add(work)
  }
  // A run that was killed may have left something.
  inBackground(works.clear())

  async function open(ref: FolderRef): Promise<{ folder: OpenFolder; git: GoalGit }> {
    const folder = await folders.openFolder(ref)
    if (isClosed(folder)) throw new HttpError(folder.status, folder.code, folder.reason)
    const git = await repositoryOf(folder.root)
    const why = folder.box.reason
    // A folder that has its Git hears of the box from whoever needs it.
    return { folder, git: isOpen(git) && why !== null ? { state: 'cant', why } : git }
  }
  async function openNew(ref: FolderRef): Promise<{ folder: OpenFolder; isNew: boolean }> {
    const { folder, git } = await open(ref)
    if (git.state === 'cant') throw conflict(git.why)
    if (!isOpen(git)) throw conflict('Git is set up in this folder already.')
    return { folder, isNew: git.state === 'none' }
  }
  const lookAt = async ({ root }: OpenFolder, isNew: boolean, how: LookAs) => {
    const lists = await personsLists(places, isNew ? null : path.join(root, '.git'))
    const look = await lookAtFolder(root, lists, { limits: deps.limits, ...how })
    const more = { root, home: places.home, isSure: lists.isSure, seen: seenOf(root, look, isNew) }
    return { look, shown: shownOf(look, more) }
  }
  /** Null: something changed in the meantime, and there is no first version. */
  async function ask(folder: GitFolder, asked: GitAsk): Promise<GitDone | null> {
    const done = await run(folder, asked)
    if (done.outcome === 'changed') return null
    if (done.outcome !== 'done') throw refusalOf(done.outcome, done.said, asked.act)
    return done
  }
  /**
   * The look and the first version of exactly that: the bytes that were looked at are kept in a folder of Score's own, and Git gets those.
   * `seen`: what the person was shown; when it is something else, only the look comes back. `left`: what Git would still take of what
   * was left out; null: something changed in the meantime, and nothing was saved.
   */
  async function save(
    folder: OpenFolder,
    isNew: boolean,
    how: LookAs & { seen?: string; author: CodeAuthor | null },
  ) {
    const { ref, root, key } = folder
    const author = how.author ?? undefined
    await works.clear()
    const own = await works.begin().catch((error: unknown) => {
      throw ownFailure(error)
    })
    let dir: DirHandle | null = null
    try {
      dir = await new WorkspaceAccess(root, []).acquireDir(root)
      const { base } = dir
      const wasEmpty = isNew && (await hasGitName(base))
      // In a repository that is there Git has to find it, so it lies among Git's own files.
      const at = isNew ? '.' : `.git/${newName()}`
      const place = isNew ? path.join(await deps.workPlace(), newName()) : path.join(root, at)
      await own.makeAt(place)
      const { keep, numberOf } = await createTexts(place)
      const { look, shown } = await lookAt(folder, isNew, { ...how, keep })
      const nothing = { look, shown, left: null }
      if (how.seen !== undefined && how.seen !== shown.seen) return nothing
      const list = look.ignore && (await listStep(base, look.ignore))
      if (look.ignore && !list) return nothing
      if (list) await keep(LIST, list.text)
      const files = [...look.files.map(([name, mode]) => [name, mode] as const), ...(list ? [[LIST, list.mode] as const] : [])] // prettier-ignore
      const made = await ask(
        { ref, root: isNew ? place : root, key },
        {
          ...{ act: 'first', isNew, at, author },
          body: json({
            files: files.map(([name, mode]) => [name, mode, numberOf(name)]),
            message: MESSAGE,
          }),
        },
      )
      if (made === null || (list && !(await list.write()))) return nothing
      const beside = async () => {
        const near = path.join(root, `.git-${newName()}`)
        await own.makeAt(near)
        return near
      }
      if (isNew && !(await putGit(base, path.join(place, '.git'), wasEmpty, beside))) return nothing
      const out = [...look.out, ...look.maybe].filter((one) => ('isOut' in one ? one.isOut : !one.isSaved)) // prettier-ignore
      const { id, before } = made
      const done = await ask(
        { ref, root, key },
        {
          ...{ act: 'firstSet', isNew, at, author },
          body: json({ id, before, out: out.map((one) => one.path) }),
        },
      )
      if (done === null) return nothing
      // Of these the window said so before the press.
      const said = new Set(out.flatMap((one) => (one.isLoose ? [one.path] : [])))
      const left = (done.left ?? []).map((name) => Buffer.from(name, 'latin1').toString())
      return { ...nothing, left: left.filter((name) => !said.has(name)), out: out.length }
    } catch (error) {
      throw ownFailure(error)
    } finally {
      await dir?.close()
      await own.end()
    }
  }
  /** In a folder that Score made. An agent may be at work in it, so it is looked at again when something changed. */
  const setUpOwn = (folder: OpenFolder): Promise<void> =>
    inTurn(folder, async () => {
      for (let n = 0; n < TRIES && !closing; n += 1) {
        const { git } = await open(folder.ref)
        if (!isOpen(git)) return
        const isNew = git.state === 'none'
        if ((await save(folder, isNew, { author: null })).left) return
      }
    })

  return {
    async stateOf(ref) {
      const { folder, git } = await open(ref)
      if (git.state === 'cant' || !(await isMade(folder.root, ref))) return git
      let why: string | null = null
      if (isOpen(git))
        await setUpOwn(folder).catch((error: unknown) => {
          onError(error)
          if (error instanceof HttpError && error.code === OWN_FAILURE) why = error.message
        })
      if (why !== null) return { state: 'cant', why }
      // Where it failed, the person gets the button as in any other folder.
      return (await repositoryOf(folder.root)).state === 'ready' ? { state: 'made' } : git
    },
    async look(ref, choices) {
      const { folder, isNew } = await openNew(ref)
      return (await lookAt(folder, isNew, { choices })).shown
    },
    async setUp(ref, seen, choices) {
      const { folder } = await openNew(ref)
      return inTurn(folder, async () => {
        for (let n = 0; n < TRIES; n += 1) {
          const { isNew } = await openNew(ref)
          const done = await save(folder, isNew, { seen, choices, author: deps.author() })
          const { shown, left } = done
          if (left) return { state: 'set', files: shown.names.length, out: done.out, loose: left }
          if (shown.seen !== seen) return { state: 'changed', look: shown }
        }
        // It looks as it was shown, and yet something else was there each time.
        throw refusalOf('changed', '', 'first')
      })
    },
    begin(ref) {
      if (closing) return
      const work = async () => {
        const { folder, git } = await open(ref)
        if (isOpen(git) && (await isMade(folder.root, ref))) await setUpOwn(folder)
      }
      inBackground(work())
    },
    async close() {
      closing = true
      while (underWay.size > 0) await Promise.all(underWay)
    },
  }
}
