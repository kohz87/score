import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import type { GitRemote } from '@score/contract'
import { HttpError } from '../../errors.ts'
import type { Sandbox } from '../../runtimes/score/tools/sandbox.ts'
import { nameOf, remotesOf, settingsOf } from '../git/git-parse.ts'
import type { GitRows } from '../git/git-rows.ts'
import { createGitAsk, inTurn, TRANSFER_MAX_BYTES, type GitFolder } from '../git/git-run.ts'
import { refusalOf } from '../git/refusals.ts'
import { dropFile, keepTransferFolder, putIn, takeOut } from '../git/transfer-file.ts'
import { isBundle } from '../remote/bundle-file.ts'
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
/** What would be lost with a copy. */
export interface WorkLeft {
  files: number
  /** Branches, tags, stashes and the like with commits that the project's main branch doesn't have. */
  unmerged: number
  /** Folders that belong to the copy's Git beside it. Score can't look into them. */
  worktrees: number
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
  commit: string
  /** Changed since `base`; names that aren't UTF-8 are only counted. */
  files: { path: string; added: number | null; removed: number | null }[]
  filesLeft: number
}
/** So many changed files are named. */
export const SAVED_SHOWN = 200
export interface CopyGit {
  project(folder: GitFolder): Promise<ProjectNow>
  about(folder: GitFolder, now: ProjectNow): Promise<About>
  begin(copy: GitFolder, from: ProjectNow): Promise<void>
  /** A new branch in the copy at exactly `head` of the project. `known`: a commit that the copy has. */
  job(
    folder: GitFolder,
    copy: GitFolder,
    job: { main: string; head: string; branch: string; known: string | null },
  ): Promise<void>
  /** After a job that was cut off. Whether it is begun all the same; else everything is as it was. */
  putBack(copy: GitFolder): Promise<boolean>
  uncommitted(copy: GitFolder): Promise<number>
  workLeft(folder: GitFolder, copy: GitFolder, main: string): Promise<WorkLeft>
  /** What the copy's files are now; with a `message` they are committed on `branch` (decision 241). */
  save(
    copy: GitFolder,
    job: { branch: string; base: string; message: string | null },
  ): Promise<Saved>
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
    begin: (copy, { main, head, remotes }) =>
      inTurn(copy, async () => {
        const settings = remotes.flatMap(({ name, address }) => [
          [`remote.${name}.url`, address] as const,
          [`remote.${name}.pushurl`, NO_PUSH] as const,
        ])
        const format = head.length === 64 ? 'sha256' : 'sha1'
        await ask(copy, { act: 'begin', format, main, settings })
      }),
    async job(folder, copy, { main, head, branch, known }) {
      const name = randomUUID()
      const file = path.join(onTheWay, `${name}.bundle`)
      await mkdir(onTheWay, { recursive: true, mode: 0o700 })
      try {
        const packed = await inTurn(folder, () =>
          keepTransferFolder(folder.root, async () => {
            const wanted = { head, branch: main, name, known: known === null ? [] : [known] }
            const done = await ask(folder, { act: 'pack', ...wanted })
            if (done.packed) await takeOut(folder.root, name, file, TRANSFER_MAX_BYTES)
            return done.packed === true
          }),
        )
        if (packed && !(await isBundle(file))) throw refusalOf('changed', '', 'pack')
        await inTurn(copy, async () => {
          try {
            if (packed) await putIn(copy.root, name, file)
            await rm(file, { force: true })
            await ask(copy, { act: 'job', main, branch, id: head, known, name, packed })
          } finally {
            await dropFile(copy.root, name)
          }
        })
      } finally {
        await rm(file, { force: true })
      }
    },
    putBack: (copy) =>
      inTurn(copy, async () => (await ask(copy, { act: 'putBack' })).moved === true),
    uncommitted: (copy) =>
      inTurn(copy, async () => {
        const { files } = await ask(copy, { act: 'work' })
        if (files === undefined) throw refusalOf('failed', '', 'work')
        return files
      }),
    save: (copy, { branch, base, message }) =>
      inTurn(copy, async () => {
        const body = Buffer.from(message ?? '')
        const done = await ask(copy, { act: 'save', branch, base, show: SAVED_SHOWN, body })
        if (done.moved)
          throw conflict(
            `The goal’s copy isn’t on its branch ${branch} any more, so Score commits nothing there. Switch it back, then go on.`,
          )
        const { tree, id, counts, files } = done
        if (!tree || !id || !counts || files === undefined) throw refusalOf('failed', '', 'save')
        const named = counts.flatMap(({ path: raw, ...count }) => {
          const name = nameOf(raw)
          return name === null ? [] : [{ path: name, ...count }]
        })
        return { tree, commit: id, files: named, filesLeft: files - named.length }
      }),
    async workLeft(folder, copy, main) {
      const {
        files,
        tips,
        more,
        worktrees = 0,
      } = await inTurn(copy, () => ask(copy, { act: 'work' }))
      if (files === undefined || !tips) throw refusalOf('failed', '', 'work')
      const left = await inTurn(folder, () => ask(folder, { act: 'unmerged', main, ids: tips }))
      if (!left.tips) throw refusalOf('failed', '', 'unmerged')
      return { files, unmerged: left.tips.length + Number(more === true), worktrees }
    },
  }
}
