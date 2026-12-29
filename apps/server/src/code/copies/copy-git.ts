import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import type { GoalPlaces, GitRemote } from '@score/contract'
import { HttpError } from '../../errors.ts'
import type { Sandbox } from '../../runtimes/score/tools/sandbox.ts'
import { nameOf, remotesOf, settingsOf, stateOf } from '../git/git-parse.ts'
import type { GitRows } from '../git/git-rows.ts'
import {
  createGitAsk,
  inTurn,
  TRANSFER_MAX_BYTES,
  type GitFolder,
  type GitDone,
  type HomeAsk,
} from '../git/git-run.ts'
import { refusalOf } from '../git/refusals.ts'
import { dropFile, keepTransferFolder, putIn, takeOut } from '../git/transfer-file.ts'
import { isBundle } from '../remote/bundle-file.ts'
import { MADE_AGAIN } from '../git-setup/leave-out.ts'
import type { Never } from './brought.ts'
import { shownName, troubleWords } from './copy-words.ts'
import { LOADED_FROM } from './left-out.ts'

// Git for the copies of a project (decision 239), all of it in the box. Commits go from the project to its copy as one file, a
// bundle of its main branch: nothing else of the project is read, so nothing that Git doesn't know can come along.

export interface ProjectNow {
  main: string
  /** The newest commit of its main branch. */
  head: string
  /** Files that aren't committed there. */
  uncommitted: number
  remotes: readonly GitRemote[]
}
/** Names come from the box as bytes. */
const placesFor = (places: GoalPlaces): GoalPlaces => ({
  ...places,
  first: places.first.map(({ name, count }) => ({
    ...{ name: shownName(Buffer.from(name, 'latin1').toString()), count },
  })),
})
/** What is in a copy and perhaps nowhere else. */
export interface InCopy {
  /** Not committed. */
  files: number
  /** The newest commits of all its branches, tags, stashes and the like; `more`: there are others. */
  tips: string[]
  more: boolean
  /** Folders that belong to the copy's Git beside it. Score can't look into them. */
  worktrees: number
  /** What Git ignores and nobody can surely make again: how many files, or more than that. */
  ignored: { count: number; more: boolean }
  /** All its files that aren't committed. */
  places: GoalPlaces
  /** Another one whenever anything of all this is another. */
  state: string
}
/** What the person should know of what comes along. */
export interface About {
  /** Commits that a remote's main branch had when it was last asked, and the project's doesn't have. */
  behind: number
  /** Large files are kept elsewhere and come as a line of text. */
  lfs: boolean
  /** Files that Git ignores now and that were committed once: how many, and the first of them. */
  once: number
  names: string[]
  /** Files that were committed once and of which nobody can tell whether Git ignores them now. */
  unsure: number
  /** What the main branch has of the files a coding program reads by itself. Null: too many. */
  tracked: ReadonlySet<string> | null
}
export interface Saved {
  /** The same id: the same files. */
  tree: string
  /** Null: nothing could be committed; `trouble` says why. */
  commit: string | null
  /** Changed since `base`; names that aren't UTF-8 are only counted. */
  files: { path: string; added: number | null; removed: number | null }[]
  filesLeft: number
  /** What isn't as it should be in the copy, in a sentence. */
  trouble: string | null
  /** It is one that the person has to know of at once. */
  isGrave: boolean
  /** Worktrees of sub-agents with work that isn't on the goal's branch. */
  leftBehind: string[]
  /** Left out for its name. `isFree`: its text was never brought along. */
  notSaved: Named[]
  /** In a commit all the same; the first of them are in `trouble`. */
  held: Named[]
}
export interface Named {
  path: string
  isFree: boolean
}
/** So many changed files are named. */
export const SAVED_SHOWN = 200
export interface CopyGit {
  project(folder: GitFolder): Promise<ProjectNow>
  about(folder: GitFolder, now: ProjectNow): Promise<About>
  /** Files of the project that aren't in Git, but for `but`; `more`: there may be others. */
  stays(folder: GitFolder, but: readonly string[]): Promise<{ places: GoalPlaces; more: boolean }>
  /** Which of these folders of the project Git ignores. */
  ignored(folder: GitFolder, names: readonly string[]): Promise<ReadonlySet<string>>
  begin(copy: GitFolder, from: ProjectNow): Promise<void>
  /**
   * A new branch in the copy at exactly `head` of the project. `known`: a commit that the copy has. `aside`: what is open there is
   * kept on a branch of this name; without it nothing is begun then. Comes back with the branches that were made for it.
   */
  job(
    folder: GitFolder,
    copy: GitFolder,
    job: { main: string; head: string; branch: string; known: string | null; aside?: string },
  ): Promise<string[]>
  /** After a job that was cut off. Whether it is begun all the same; else everything is as it was. */
  putBack(copy: GitFolder): Promise<boolean>
  /** Without files of these names, which are never committed. */
  uncommitted(copy: GitFolder, never?: Pick<Never, 'names' | 'freed'>): Promise<number>
  /** Where such a file is in a commit since `base` all the same: a few of the paths. */
  broughtIn(copy: GitFolder, at: { base: string; id: string; never: Never }): Promise<string[]>
  /** Whether the branch has the commit. */
  has(folder: GitFolder, branch: string, id: string): Promise<boolean>
  /** `brought`: what came along, by its name in the copy, with Git's ids of its texts. */
  inCopy(copy: GitFolder, brought: readonly { name: string; ids: string[] }[]): Promise<InCopy>
  /** Those of these commits that the project's main branch doesn't have. */
  unmerged(folder: GitFolder, main: string, ids: readonly string[]): Promise<string[]>
  /** What the copy's files are now; with a `message` they are committed on `branch` (decision 241). */
  save(
    copy: GitFolder,
    job: { branch: string; base: string; message: string | null; never?: Never },
  ): Promise<Saved>
  /** The newest commit of a branch; null: there is no such branch. */
  tip(folder: GitFolder, branch: string): Promise<string | null>
  /** The person's folder: the branch it is on, its newest commit and how many files aren't committed. */
  now(folder: GitFolder): Promise<{ on: string | null; head: string | null; open: number }>
  /** The copy's branch goes into the person's folder, and with `into` its commits into the branch the folder is on (decision 243). */
  home(
    copy: GitFolder,
    folder: GitFolder,
    work: Pick<HomeAsk, 'branch' | 'id' | 'into' | 'head' | 'author'> & { message: string },
  ): Promise<void>
  /** Files an earlier server left on their way are gone. */
  tidy(): Promise<void>
}

/** A push without another address ends here: this is no repository. */
export const NO_PUSH = '/dev/null'
const MAINS = ['main', 'master']
const conflict = (message: string) => new HttpError(409, 'conflict', message)

export function createCopyGit(deps: {
  sandbox: Pick<Sandbox, 'run'>
  rows: GitRows
  sleep(ms: number): Promise<unknown>
  /** Score's own folder. */
  home: string
}): CopyGit {
  const ask = createGitAsk(deps)
  const onTheWay = path.join(deps.home, 'code', 'to-copies')
  /** The commits of a branch go from one folder into another as a file; `known`: one that the other has. */
  async function carry(
    from: GitFolder,
    to: GitFolder,
    { head, branch, known }: { head: string; branch: string; known: string | null },
    takeIn: (name: string, packed: boolean) => Promise<GitDone>,
  ): Promise<GitDone> {
    const name = randomUUID()
    const file = path.join(onTheWay, `${name}.bundle`)
    await mkdir(onTheWay, { recursive: true, mode: 0o700 })
    try {
      const packed = await inTurn(from, () =>
        keepTransferFolder(from.root, async () => {
          const wanted = { head, branch, name, known: known === null ? [] : [known] }
          const done = await ask(from, { act: 'pack', ...wanted })
          if (done.packed) await takeOut(from.root, name, file, TRANSFER_MAX_BYTES)
          return done.packed === true
        }),
      )
      if (packed && !(await isBundle(file))) throw refusalOf('changed', '', 'pack')
      return await inTurn(to, async () => {
        try {
          if (packed) await putIn(to.root, name, file)
          await rm(file, { force: true })
          return await takeIn(name, packed)
        } finally {
          await dropFile(to.root, name)
        }
      })
    } finally {
      await rm(file, { force: true })
    }
  }

  return {
    tidy: () => rm(onTheWay, { recursive: true, force: true }),
    project: (folder) =>
      inTurn(folder, async () => {
        const { state } = await ask(folder, { act: 'state' })
        if (!state) throw refusalOf('failed', '', 'state')
        const names = state.branches.split('\n').map((ref) => nameOf(ref.slice(11)))
        const main = MAINS.find((name) => names.includes(name))
        if (main === undefined)
          throw conflict(
            'This project has no branch “main” or “master” with a commit, so Score can’t tell what a copy should begin from.',
          )
        const { id } = await ask(folder, { act: 'branchTip', branch: main })
        if (id === undefined) throw refusalOf('changed', '', 'state')
        const remotes = remotesOf(settingsOf(state.settings))
        return { main, head: id, uncommitted: state.rows.length + state.more, remotes }
      }),
    about: (folder, { main, remotes }) =>
      inTurn(folder, async () => {
        const names = remotes.map(({ name }) => name)
        const { about } = await ask(folder, {
          act: 'about',
          main,
          remotes: names,
          from: LOADED_FROM,
        })
        if (!about) throw refusalOf('failed', '', 'about')
        const known = (some: string[]) => some.flatMap((name) => nameOf(name) ?? [])
        const tracked = about.tracked && new Set(known(about.tracked))
        return { ...about, names: known(about.names), tracked }
      }),
    ignored: (folder, asked) =>
      inTurn(folder, async () => {
        const { names } = await ask(folder, { act: 'ignored', names: asked })
        if (!names) throw refusalOf('failed', '', 'about')
        return new Set(names.flatMap((name) => nameOf(name) ?? []))
      }),
    begin: (copy, { main, head, remotes }) =>
      inTurn(copy, async () => {
        const settings = remotes.flatMap(({ name, address }) => [
          [`remote.${name}.url`, address] as const,
          [`remote.${name}.pushurl`, NO_PUSH] as const,
        ])
        const format = head.length === 64 ? 'sha256' : 'sha1'
        await ask(copy, { act: 'begin', format, main, settings })
      }),
    async job(folder, copy, { main, head, branch, known, aside }) {
      const { kept = [] } = await carry(
        folder,
        copy,
        { head, branch: main, known },
        (name, packed) =>
          ask(copy, {
            act: 'job',
            main,
            branch,
            id: head,
            known,
            name,
            packed,
            ...(aside && { aside }),
          }),
      )
      return kept
    },
    tip: (folder, branch) =>
      inTurn(folder, async () => (await ask(folder, { act: 'branchTip', branch })).id ?? null),
    now: (folder) =>
      inTurn(folder, async () => {
        const { state } = await ask(folder, { act: 'state' })
        if (!state) throw refusalOf('failed', '', 'state')
        const { branch, head } = stateOf(state, false)
        return { on: branch, head, open: state.rows.length + state.more }
      }),
    async home(copy, folder, { message, ...work }) {
      await carry(
        copy,
        folder,
        { head: work.id, branch: work.branch, known: work.head },
        (name, packed) =>
          ask(folder, { act: 'home', ...work, name, packed, body: Buffer.from(message) }),
      )
    },
    putBack: (copy) =>
      inTurn(copy, async () => (await ask(copy, { act: 'putBack' })).moved === true),
    broughtIn: (copy, { base, id, never }) =>
      inTurn(copy, async () => {
        const { names } = await ask(copy, { act: 'inBranch', base, id, ...never })
        if (!names) throw refusalOf('failed', '', 'inBranch')
        return names.map((name) => nameOf(name) ?? 'A file')
      }),
    has: (folder, branch, id) =>
      inTurn(folder, async () => {
        const { tips } = await ask(folder, { act: 'unmerged', main: branch, ids: [id] })
        return tips?.length === 0
      }),
    uncommitted: (copy, { names, freed } = { names: [], freed: [] }) =>
      inTurn(copy, async () => {
        const { files } = await ask(copy, { act: 'work', names, freed })
        if (files === undefined) throw refusalOf('failed', '', 'work')
        return files
      }),
    save: (copy, { branch, base, message, never = { names: [], ids: [], freed: [] } }) =>
      inTurn(copy, async () => {
        const body = Buffer.from(message ?? '')
        const done = await ask(copy, {
          act: 'save',
          branch,
          base,
          show: SAVED_SHOWN,
          body,
          ...never,
        })
        const {
          tree,
          id = null,
          counts,
          files,
          trouble,
          left = [],
          held = [],
          named: out = [],
        } = done
        if (!tree || !counts || files === undefined) throw refusalOf('failed', '', 'save')
        const named = counts.flatMap(({ path: raw, ...count }) => {
          const name = nameOf(raw)
          return name === null ? [] : [{ path: name, ...count }]
        })
        const known = (some: string[]) => some.flatMap((name) => nameOf(name) ?? [])
        const those = (some: { path: string; free: boolean }[]) =>
          some.flatMap(({ path: raw, free: isFree }) => {
            const name = nameOf(raw)
            return name === null ? [] : [{ path: name, isFree }]
          })
        return {
          ...{ tree, commit: id, files: named, filesLeft: files - named.length },
          trouble: trouble ? troubleWords(trouble.kind, branch, known(trouble.names)) : null,
          isGrave: trouble?.kind === 'committed',
          ...{ leftBehind: known(left), notSaved: those(out), held: those(held) },
        }
      }),
    async inCopy(copy, brought) {
      const wanted = { act: 'lost', brought, again: MADE_AGAIN } as const
      const done = await inTurn(copy, () => ask(copy, wanted))
      const { files, tips, more = false, worktrees = 0, ignored, places, mark: state } = done
      if (files === undefined || !tips || !ignored || !places || !state)
        throw refusalOf('failed', '', 'lost')
      return { files, tips, more, worktrees, ignored, places: placesFor(places), state }
    },
    async stays(folder, but) {
      const wanted = { act: 'stays', but, again: MADE_AGAIN } as const
      const { places, more = false } = await inTurn(folder, () => ask(folder, wanted))
      if (!places) throw refusalOf('failed', '', 'lost')
      return { places: placesFor(places), more }
    },
    async unmerged(folder, main, ids) {
      const { tips } = await inTurn(folder, () => ask(folder, { act: 'unmerged', main, ids }))
      if (!tips) throw refusalOf('failed', '', 'unmerged')
      return tips
    },
  }
}
