import type { CodeAuthor } from '@score/contract'
import type { ScoreDb } from '../../db/index.ts'
import type { GoalHome, HomeWork } from '../../domain/goals/work/place.ts'
import { HttpError } from '../../errors.ts'
import { folderKey } from '../../workspace/agent-workspace.ts'
import { isClosed, type CodeFolders, type OpenFolder } from '../folders.ts'
import type { GitFolder } from '../git/git-run.ts'
import type { CodeRemote } from '../remote/push-pull.ts'
import { neverOf } from './brought.ts'
import type { CopyGit } from './copy-git.ts'
import { broughtWords } from './copy-words.ts'
import { branchIn, isThere } from './copy-place.ts'
import { createCopyStore } from './copy-store.ts'

// The way of a goal's work from its copy to the person (decision 243): into the branch their own folder is on, or, as every push of
// Code, to the folder's remote after its card. Each only because the person pressed it, and with what they were shown.

const conflict = (message: string) => new HttpError(409, 'conflict', message)
const GONE = 'The copy of this goal isn’t there any more, so its work can’t be taken from it.'

export function createGoalHome(deps: {
  db: ScoreDb
  folders: Pick<CodeFolders, 'openFolder'>
  git: Pick<CopyGit, 'now' | 'tip' | 'home' | 'uncommitted' | 'broughtIn' | 'has'>
  remote: Pick<CodeRemote, 'push'>
  /** Whose name stands on the person's commits; null: they didn't say. */
  author(): CodeAuthor | null
  clock(): number
}): GoalHome {
  const { db, folders, git, remote, author } = deps
  const store = createCopyStore(db, deps.clock)

  /** The copy, its branch as it is now, and the folder it was made from. */
  async function open({ root, branch, base = null, brought = [] }: HomeWork) {
    const row = store.all().find((one) => one.root === root)
    if (row?.state !== 'ready' || !(await isThere(root))) throw conflict(GONE)
    const folder: OpenFolder = await openProject(row.source_ref)
    if (folder.root !== row.source)
      throw conflict('The project lies in another folder now than the one this copy was made from.')
    const copy: GitFolder = { ref: `agent:${row.agent_id}`, root, key: folderKey(root) }
    const tip = await git.tip(copy, branch)
    if (tip === null) throw conflict(`The copy has no branch ${branch} any more.`)
    const never = neverOf(brought)
    if (brought.length > 0) {
      const named = base === null ? null : await git.broughtIn(copy, { base, id: tip, never })
      if (named === null) throw conflict(GONE)
      if (named.length > 0) throw conflict(broughtWords(named))
    }
    const left = (await branchIn(root)) === branch ? await git.uncommitted(copy, never.names) : 0
    if (left > 0)
      throw conflict(
        `The goal’s copy has ${left === 1 ? 'a file that isn’t' : `${left} files that aren’t`} committed, so not all of the work would come along. Nothing was done.`,
      )
    return { copy, folder, tip }
  }
  async function openProject(ref: Parameters<CodeFolders['openFolder']>[0]) {
    const folder = await folders.openFolder(ref)
    if (isClosed(folder)) throw new HttpError(folder.status, folder.code, folder.reason)
    const reason = folder.git.reason ?? folder.box.reason
    if (reason !== null) throw conflict(reason)
    return folder
  }

  return {
    async look(work) {
      const { branch } = work
      const { folder, tip } = await open(work)
      const { on: into, head, open: files } = await git.now(folder)
      if (into === null || head === null)
        throw conflict(
          'The project isn’t on a branch right now, so there is nothing to merge into.',
        )
      if (into === branch)
        throw conflict(
          `The project is on ${branch} itself. Switch it to the branch you want this in.`,
        )
      if (files > 0)
        throw conflict(
          `The project has ${files === 1 ? 'a file that isn’t' : `${files} files that aren’t`} committed. Commit or discard ${files === 1 ? 'it' : 'them'} first.`,
        )
      return { into, head, tip }
    },
    async merge(goal, { into, head, tip }) {
      const { branch } = goal
      const { copy, folder, tip: now } = await open(goal)
      if (now !== tip)
        throw conflict('The work has changed since you looked, so nothing was merged. Look again.')
      const message = `Merge ${branch}, a goal in Score`
      const work = { branch, id: tip, into, head, author: author() ?? undefined, message }
      await git.home(copy, folder, work)
    },
    async has(work, into, commit) {
      const { folder } = await open(work)
      return git.has(folder, into, commit)
    },
    async push(work, merged) {
      const { branch } = work
      const { copy, folder, tip } = await open(work)
      if (merged === null)
        await git.home(copy, folder, {
          ...{ branch, id: tip, into: null, head: (await git.now(folder)).head },
          ...{ author: undefined, message: '' },
        })
      const wanted = merged ?? branch
      const head = await git.tip(folder, wanted)
      if (head === null) throw conflict(`The project has no branch ${wanted} any more.`)
      return remote.push(folder, { branch: wanted, head })
    },
  }
}
