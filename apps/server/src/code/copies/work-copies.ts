import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { ScoreDb } from '../../db/index.ts'
import { copyKey, heldCopies } from '../../domain/copy-holds.ts'
import { HttpError } from '../../errors.ts'
import { withKeyedLock } from '../../keyed-lock.ts'
import type { CheckSpawner } from '../../runtimes/check/spawn-check.ts'
import type { Disk } from '../../runtimes/score/sandbox/disk-guard.ts'
import { folderKey } from '../../workspace/agent-workspace.ts'
import { checkRoot, type RootPolicy } from '../../workspace/policy.ts'
import { gitHooks, gitOf, isClosed, type CodeFolders, type OpenFolder } from '../folders.ts'
import { inTurn, type GitFolder } from '../git/git-run.ts'
import { refusalOf } from '../git/refusals.ts'
import { dropTransferFolder } from '../git/transfer-file.ts'
import { branchFor, ownNames } from './copy-branch.ts'
import { assertIdle, folderOfChat, lifeOf, type ChatFolder } from './copy-chat.ts'
import type { CopyGit, ProjectNow } from './copy-git.ts'
import { checkedCommand, createCopyInstall } from './copy-install.ts'
import { assertRoom } from './copy-room.ts'
import {
  branchIn,
  copiesPlace,
  COPIES,
  copyRoot,
  isHalfSwitched,
  isThere,
  makeCopyFolder,
  placeIsThere,
  removeCopy,
} from './copy-place.ts'
import { createCopyStore, type Chat, type CopyRow, type InstallEnd } from './copy-store.ts'
import { keptNote, lostWords, notesOf, uncommittedNote } from './copy-words.ts'
import { leftOut, missingFrom, missingIn, type LeftOut } from './left-out.ts'

// A full copy of a project for the long work of one chat and agent (decision 239), made from the main branch as it was committed;
// what else lies in the project is neither taken nor touched. The chat's next job goes on in the same folder, on a new branch.

export interface ProjectLook extends Pick<ProjectNow, 'main' | 'head' | 'uncommitted'> {
  /** The project's real path. */
  source: string
  /** For the person: what doesn't come along, and what does although they may not expect it. */
  notes: string[]
  leftOut: LeftOut[]
  /** There may be more than these. */
  leftOutMore: boolean
  /** What the person set, or null. */
  install: string | null
  /** The copy this chat has already. */
  copy: Pick<WorkCopy, 'id' | 'root'> | null
  /** How many jobs its copy has had; 0 without one. */
  jobs: number
}
/** Of the look that the person decided on. A second press finds one job more. */
export type Seen = Pick<ProjectLook, 'main' | 'head' | 'jobs'>
export interface WorkCopy extends Chat {
  id: string
  /** False: the chat was deleted, and its copy stays until somebody removes it. */
  chatIsThere: boolean
  source: string
  root: string
  state: CopyRow['state']
  main: string
  branch: string | null
  base: string | null
  jobs: number
  /** Bytes on the disk. */
  size: number
  madeAt: string
  lastUsed: string
  install: {
    state: NonNullable<CopyRow['install_state']>
    code: number | null
    output: string
  } | null
  leftOut: LeftOut[]
  /** There may be more than these. */
  leftOutMore: boolean
}
export interface WorkCopies {
  look(chat: Chat): Promise<ProjectLook>
  /** The chat's copy on a new branch from `seen.head`, made when there is none. `branch` left out: Score names it. `levels`: so
   * many folders above a new copy are only its own (decision 242). */
  startJob(
    chat: Chat,
    /** `aside`: what is open in the copy is kept on a branch of its own, and the job begins all the same. */
    job: { seen: Seen; branch?: string; levels?: number; aside?: boolean },
  ): Promise<{ copy: WorkCopy; note: string | null }>
  list(): Promise<WorkCopy[]>
  /** `evenWork`: the person was told what isn't merged and said yes. */
  remove(id: string, options?: { evenWork?: boolean }): Promise<void>
  /** For every copy of the project this chat works in. Null: none any more. */
  setInstall(chat: Chat, command: string | null): Promise<void>
  install(id: string): Promise<InstallEnd>
  /** What an earlier server left half done is finished or gone. */
  ready: Promise<void>
  close(): Promise<void>
}
export interface WorkCopiesDeps {
  db: ScoreDb
  /** Score's own folder. */
  home: string
  /** The folder of the agents' workspaces, as it is now. */
  base(): string
  policy: RootPolicy
  /** Where Claude Code keeps the person's settings, and what it remembers of each folder. */
  claude: string
  folders: Pick<CodeFolders, 'openFolder' | 'openFiles'>
  git: CopyGit
  spawn: CheckSpawner
  disk: Disk
  clock(): number
  onError(this: void, error: unknown): void
  /** Starts the turns that waited for a copy. */
  kick(this: void): void
}

const conflict = (message: string) => new HttpError(409, 'conflict', message)
const noCopy = () => new HttpError(404, 'not_found', 'Couldn’t find that copy. It may be gone.')
const MOVED =
  'This copy was made from another folder than the one this chat works in now, so the next job wasn’t begun. Remove the copy, then start again.'
const NOT_THERE =
  'The folder of this copy isn’t there any more, or it is a link now. Remove the copy from the list, then start again.'
const AWAY =
  'Score’s folder for copies isn’t there right now, so nothing was done. Perhaps its disk isn’t connected.'

export function createWorkCopies(deps: WorkCopiesDeps): WorkCopies {
  const { db, home, policy, folders, git, disk, onError, kick } = deps
  const places = { home: policy.home, claude: deps.claude }
  const store = createCopyStore(db, deps.clock)
  const installs = createCopyInstall({ store, spawn: deps.spawn })
  const underWay = new Set<Promise<unknown>>()
  let closing = false

  const ready = recover().catch(onError)

  const release = (chat: Chat) => {
    heldCopies.delete(copyKey(chat.jobId, chat.agentId))
    kick()
  }
  /** No turn of the chat begins meanwhile. */
  async function held<T>(chat: Chat, work: () => Promise<T>): Promise<T> {
    heldCopies.add(copyKey(chat.jobId, chat.agentId))
    try {
      return await work()
    } finally {
      release(chat)
    }
  }
  /** One thing at a time for a chat's copy, none beside a turn, and none once Score is being stopped. */
  async function alone<T>(chat: Chat, work: () => Promise<T>): Promise<T> {
    const { jobId, agentId } = chat
    const row = store.ofChat(chat)
    // It can take an hour, so nothing waits for it.
    if (row && installs.runs(row.id))
      throw conflict('Packages are still being installed in this copy. Wait for that first.')
    const mine = withKeyedLock(`work-copy:${jobId}:${agentId}`, async () => {
      await ready
      if (closing) throw conflict('Score is being stopped, so nothing new starts.')
      return held(chat, () => {
        db.read((sqlite) => assertIdle(sqlite, chat))
        return work()
      })
    })
    const over = mine.catch(() => undefined).finally(() => underWay.delete(over))
    underWay.add(over)
    return mine
  }
  const chatOf = ({ job_id: jobId, agent_id: agentId }: CopyRow): Chat => ({ jobId, agentId })
  const folderOf = ({ agent_id, root }: CopyRow): GitFolder => ({
    ...{ ref: `agent:${agent_id}`, root, key: folderKey(root) },
  })

  const refOf = (chat: Chat) => db.read((sqlite) => folderOfChat(sqlite, chat))
  async function projectOf({ ref }: Pick<ChatFolder, 'ref'>): Promise<OpenFolder> {
    const folder = await folders.openFolder(ref)
    if (isClosed(folder)) throw new HttpError(folder.status, folder.code, folder.reason)
    const reason = folder.git.reason ?? folder.box.reason
    if (reason !== null) throw conflict(reason)
    return folder
  }

  /** The folder goes first and its row last, so it can always be found again. */
  async function discard({ id, root }: CopyRow): Promise<void> {
    await removeCopy(root, id)
    store.gone(id)
  }
  async function discardOrSay(row: CopyRow): Promise<void> {
    try {
      await discard(row)
    } catch (error) {
      onError(error)
      throw conflict('Score couldn’t remove all of this copy. The rest is still listed: try again.')
    }
  }
  /** Whether a job that was being begun did begin: its branch is new, so the copy is on it only then. */
  async function settle(row: CopyRow): Promise<void> {
    const { id, root, going_branch, going_base } = row
    if (going_branch === null || going_base === null) return
    // Away, nobody can tell, and the row has to go on saying so.
    if (!(await isThere(root))) throw conflict(AWAY)
    const isBegun = (await isHalfSwitched(root))
      ? await git.putBack(folderOf(row))
      : (await branchIn(root)) === going_branch
    if (isBegun) store.began(id, going_branch, going_base)
    else store.notGoing(id)
  }
  async function recover(): Promise<void> {
    const rows = store.all()
    const isOpen = (row: CopyRow) => row.state !== 'ready' || row.going_branch !== null
    // Before anything is awaited, so before any turn can begin.
    for (const row of rows.filter(isOpen)) heldCopies.add(copyKey(row.job_id, row.agent_id))
    await git.tidy().catch(onError)
    for (const row of rows)
      try {
        if (row.install_state === 'running')
          store.installed(row.id, { state: 'stopped', code: null, output: '' })
        if (row.state === 'making' || row.going_branch !== null)
          await inTurn({ ref: row.source_ref, root: row.source, key: folderKey(row.source) }, () =>
            dropTransferFolder(row.source),
          ).catch(onError)
        if (row.state === 'ready') await settle(row)
        else await discard(row)
      } catch (error) {
        onError(error)
      } finally {
        if (isOpen(row)) release(chatOf(row))
      }
  }

  type Job = { main: string; head: string; branch: string }
  async function make(
    chat: Chat,
    chosen: string,
    folder: OpenFolder,
    now: ProjectNow,
    levels: number,
    wanted?: string,
  ) {
    const place = await copiesPlace(deps.base(), policy)
    await assertRoom({ disk, home }, folder.root, place, true)
    const id = randomUUID()
    const job: Job = { main: now.main, head: now.head, branch: branchFor(id, 1, now.main, wanted) }
    const root = copyRoot(place, id, levels)
    store.making({
      ...{ id, job_id: chat.jobId, agent_id: chat.agentId, root, main: now.main },
      ...{ source: folder.root, chosen, source_ref: folder.ref },
    })
    const row = store.get(id)!
    try {
      await makeCopyFolder(root)
      await git.begin(folderOf(row), now)
      await git.job(folder, folderOf(row), { ...job, known: null })
      store.began(id, job.branch, job.head)
    } catch (error) {
      store.removing(id)
      await discard(row).catch(onError)
      throw error
    }
    return id
  }
  async function goOn(
    row: CopyRow,
    chosen: string,
    folder: OpenFolder,
    now: ProjectNow,
    /** `kept` takes the branches of what was open; null: nothing may be open. */
    { wanted, kept }: { wanted: string | undefined; kept: string[] | null },
  ) {
    const { id, root } = row
    if (row.source !== folder.root || row.main !== now.main) throw conflict(MOVED)
    await assertCopy(row)
    const first = branchFor(id, row.jobs + 1, now.main, wanted)
    const { other, aside } = ownNames(id, row.jobs, first)
    // An agent may have made one of this name itself.
    const isTaken = kept !== null && (await git.tip(folderOf(row), first)) !== null
    const branch = isTaken ? other : first
    if ((await branchIn(root)) === branch) throw refusalOf('branch_exists', '', 'job')
    if (kept === null && (await git.uncommitted(folderOf(row))) > 0)
      throw refusalOf('unsaved', '', 'job')
    await assertRoom({ disk, home }, folder.root, root, false)
    store.going(id, branch, now.head, chosen)
    try {
      const job: Job = { main: now.main, head: now.head, branch }
      const made = await git.job(folder, folderOf(row), {
        ...job,
        known: row.base,
        ...(kept && { aside }),
      })
      kept?.push(...made)
      store.began(id, branch, now.head)
    } catch (error) {
      // Where that fails the row says so, and no turn begins in the copy until it is in order.
      await settle(store.get(id)!).catch(onError)
      if (store.get(id)?.branch !== branch) throw error
    }
    return id
  }
  async function assertCopy({ root }: CopyRow): Promise<void> {
    const found = await checkRoot(root, policy)
    if (!found.ok || found.real !== root) throw conflict(NOT_THERE)
    const { reason } = await gitOf(root)
    if (reason !== null) throw conflict(reason)
  }

  async function shown(row: CopyRow): Promise<WorkCopy> {
    const { id, root, source, install_state: state } = row
    const { last, chatIsThere } = db.read((sqlite) => lifeOf(sqlite, chatOf(row)))
    const [size, hooks, missing] = await Promise.all([
      disk.size(root, new AbortController().signal),
      gitHooks(source),
      missingIn(source, root),
    ])
    return {
      ...{ id, ...chatOf(row), chatIsThere, source, root, state: row.state, main: row.main },
      ...{ branch: row.branch, base: row.base, jobs: row.jobs, size, madeAt: row.made_at },
      lastUsed: last > row.used_at ? last : row.used_at,
      install:
        state === null ? null : { state, code: row.install_code, output: row.install_output ?? '' },
      leftOut: await leftOut({ source, copy: root, missing: missing.names, hooks }, places),
      leftOutMore: missing.more,
    }
  }

  /** Throws with what would be lost, or with why nobody can tell. */
  async function assertNothingLost(row: CopyRow): Promise<void> {
    if (!(await isThere(row.root))) return
    await assertCopy(row)
    const folder = await projectOf({ ref: row.source_ref })
    if (folder.root !== row.source)
      throw conflict('The project lies in another folder now, so Score can’t tell what is merged.')
    const left = await git.workLeft(folder, folderOf(row), row.main)
    const words = lostWords(left)
    if (words !== null) throw new HttpError(409, 'unmerged_work', words, left)
  }

  return {
    ready,
    async look(chat) {
      await ready
      const folder = await projectOf(refOf(chat))
      const now = await git.project(folder)
      const { main, head, uncommitted } = now
      const about = await git.about(folder, now).catch(() => null)
      // The next job begins from the main branch, so that is what counts, and not what a copy has now.
      const missing = await missingFrom(folder.root, about?.tracked ?? null)
      const [row, hooks] = [store.ofChat(chat), await gitHooks(folder.root)]
      const made = row?.state === 'ready'
      const copy = made ? row.root : path.join(deps.base(), COPIES, 'new')
      return {
        ...{
          main,
          head,
          uncommitted,
          source: folder.root,
          notes: notesOf(uncommitted, main, about),
        },
        leftOut: await leftOut(
          { source: folder.root, copy, missing: missing.names, hooks },
          places,
        ),
        leftOutMore: missing.more,
        ...{
          install: store.installOf(folder.root),
          copy: made ? { id: row.id, root: row.root } : null,
          jobs: row?.jobs ?? 0,
        },
      }
    },
    startJob: (chat, { seen, branch, levels = 0, aside = false }) =>
      alone(chat, async () => {
        const { ref, chosen } = refOf(chat)
        const folder = await projectOf({ ref })
        const found = store.ofChat(chat)
        const now = await git.project(folder)
        if (now.main !== seen.main || now.head !== seen.head)
          throw conflict(
            'The project’s main branch has moved since you looked, so nothing was begun. Look again.',
          )
        if ((found?.jobs ?? 0) !== seen.jobs)
          throw conflict(
            'A job was already begun here since you looked, so no other was. Look again.',
          )
        if (found && !(await placeIsThere(found.root))) throw conflict(AWAY)
        if (found) await settle(found)
        const row = store.ofChat(chat)
        // One whose removal had failed goes now.
        if (row && row.state !== 'ready') await discardOrSay(row)
        const kept: string[] = []
        const id =
          row?.state === 'ready'
            ? await goOn(row, chosen, folder, now, { wanted: branch, kept: aside ? kept : null })
            : await make(chat, chosen, folder, now, levels, branch)
        const notes = [uncommittedNote(now.uncommitted), keptNote(kept)]
        return { copy: await shown(store.get(id)!), note: notes.filter(Boolean).join(' ') || null }
      }),
    async list() {
      await ready
      const copies: WorkCopy[] = []
      // One after another: each is a walk through a whole folder.
      for (const row of store.all()) copies.push(await shown(row))
      return copies
    },
    async remove(id, { evenWork = false } = {}) {
      await ready
      const found = store.get(id)
      if (!found) throw noCopy()
      return alone(chatOf(found), async () => {
        const row = store.get(id)
        if (!row) throw noCopy()
        if (!(await placeIsThere(row.root))) {
          if (!evenWork) throw conflict(AWAY)
          return store.gone(id)
        }
        if (row.state === 'ready') {
          if (!evenWork) {
            await settle(row)
            await assertNothingLost(row)
          }
          // A message can have come while this looked: its turn waits, and would then work in the project.
          db.read((sqlite) => assertIdle(sqlite, chatOf(row)))
          store.removing(id)
        }
        await discardOrSay(row)
      })
    },
    async setInstall(chat, command) {
      const folder = await folders.openFiles(refOf(chat).ref)
      if (isClosed(folder)) throw new HttpError(folder.status, folder.code, folder.reason)
      store.setInstall(folder.root, command === null ? null : checkedCommand(command))
    },
    async install(id) {
      await ready
      const found = store.get(id)
      if (!found) throw noCopy()
      return alone(chatOf(found), async () => {
        const row = store.get(id)
        if (row?.state !== 'ready') throw noCopy()
        await settle(row)
        await assertCopy(row)
        return installs.run(row)
      })
    },
    async close() {
      closing = true
      installs.close()
      await ready
      while (underWay.size > 0) await Promise.all(underWay)
    },
  }
}
