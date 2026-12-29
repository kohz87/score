import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { copyKey, heldCopies } from '../../domain/copy-holds.ts'
import { HttpError } from '../../errors.ts'
import { withKeyedLock } from '../../keyed-lock.ts'
import { folderKey } from '../../workspace/agent-workspace.ts'
import { checkRoot } from '../../workspace/policy.ts'
import { gitHooks, gitOf, isClosed, type OpenFolder } from '../folders.ts'
import { inTurn, type GitFolder } from '../git/git-run.ts'
import { refusalOf } from '../git/refusals.ts'
import { dropTransferFolder } from '../git/transfer-file.ts'
import { branchFor, ownNames } from './copy-branch.ts'
import { assertIdle, folderOfChat, lifeOf, openProject, type ChatFolder } from './copy-chat.ts'
import type { ProjectNow } from './copy-git.ts'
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
import { createCopyStore, type Chat, type CopyRow } from './copy-store.ts'
import { AWAY, keptNote, lostWords, MOVED, NOT_THERE, notesOf, REPLACED, SOURCE_GONE, uncommittedNote } from './copy-words.ts' // prettier-ignore
import type { WorkCopies, WorkCopiesDeps, WorkCopy } from './copy-types.ts'
import { leftOut, missingFrom, missingIn } from './left-out.ts'
import { bringPackages } from './packages.ts'

// A full copy of a project for the long work of one chat and agent (decision 239), made from the main branch as it was committed;
// what else lies in the project is neither taken nor touched. The chat's next job goes on in the same folder, on a new branch.

export type * from './copy-types.ts'

const conflict = (message: string) => new HttpError(409, 'conflict', message)
const noCopy = () => new HttpError(404, 'not_found', 'Couldn’t find that copy. It may be gone.')

export function createWorkCopies(deps: WorkCopiesDeps): WorkCopies {
  const { db, home, policy, folders, git, disk, onError, kick } = deps
  const places = { home: policy.home, claude: deps.claude }
  const store = createCopyStore(db, deps.clock)
  const installs = createCopyInstall({ store, spawn: deps.spawn })
  const underWay = new Set<Promise<unknown>>()
  const ending = new AbortController()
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
  const projectOf = ({ ref }: Pick<ChatFolder, 'ref'>) => openProject(folders, ref)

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

  /** Whether the copy was made from what the chat works in now. */
  const isOf = (row: CopyRow, { root }: OpenFolder, { main }: ProjectNow): boolean =>
    row.source === root && row.main === main
  type Job = { main: string; head: string; branch: string }
  async function make(
    chat: Chat,
    chosen: string,
    folder: OpenFolder,
    now: ProjectNow,
    {
      levels,
      wanted,
      instead,
    }: { levels: number; wanted: string | undefined; instead: CopyRow | null },
  ) {
    const place = await copiesPlace(deps.base(), policy)
    await assertRoom({ disk, home }, folder.root, place, true)
    const id = randomUUID()
    const job: Job = { main: now.main, head: now.head, branch: branchFor(id, 1, now.main, wanted) }
    const root = copyRoot(place, id, levels)
    if (instead && !store.replaced(instead.id)) throw conflict(MOVED)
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
    if (!isOf(row, folder, now)) throw conflict(MOVED)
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

  /** What the copy was made from, also when the chat, its room or its agent has another folder by now. */
  async function sourceOf(row: CopyRow): Promise<GitFolder> {
    const { source: root, source_ref: ref } = row
    const now = await folders.openFiles(ref)
    if (!isClosed(now) && now.root === root) return projectOf({ ref })
    const found = await checkRoot(root, policy)
    if (!found.ok || found.real !== root || (await gitOf(root)).reason !== null)
      throw conflict(SOURCE_GONE)
    return { ref, root, key: folderKey(root) }
  }

  /** Throws with what would be lost, or with why nobody can tell. */
  async function assertNothingLost(row: CopyRow): Promise<void> {
    if (!(await isThere(row.root))) return
    await assertCopy(row)
    const folder = await sourceOf(row)
    const { main } = await git.project(folder)
    const left = await git.workLeft(folder, folderOf(row), main)
    const words = lostWords(left)
    if (words !== null) throw new HttpError(409, 'unmerged_work', words, left)
  }

  /** Why it can't go without a yes; null: nothing would be lost. */
  async function lossOf(row: CopyRow): Promise<HttpError | null> {
    try {
      await settle(row)
      await assertNothingLost(row)
      return null
    } catch (error) {
      if (error instanceof HttpError && error.message !== AWAY) return error
      throw error
    }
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
      const made = row?.state === 'ready' && isOf(row, folder, now)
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
        const old = row?.state === 'ready' ? row : null
        const instead = old !== null && aside && !isOf(old, folder, now) ? old : null
        const id =
          old !== null && instead === null
            ? await goOn(old, chosen, folder, now, { wanted: branch, kept: aside ? kept : null })
            : await make(chat, chosen, folder, now, { levels, wanted: branch, instead })
        const notes = [uncommittedNote(now.uncommitted), keptNote(kept), instead && REPLACED]
        return { copy: await shown(store.get(id)!), note: notes.filter(Boolean).join(' ') || null }
      }),
    async list() {
      await ready
      const copies: WorkCopy[] = []
      // One after another: each is a walk through a whole folder.
      for (const row of store.all()) copies.push(await shown(row))
      return copies
    },
    async lost(id) {
      await ready
      const found = store.get(id)
      if (!found) throw noCopy()
      return alone(chatOf(found), async () => {
        const row = store.get(id)
        if (!row) throw noCopy()
        if (!(await placeIsThere(row.root))) throw conflict(AWAY)
        return row.state === 'ready' ? ((await lossOf(row))?.message ?? null) : null
      })
    },
    async remove(id, { evenWork = false } = {}) {
      await ready
      const found = store.get(id)
      if (!found) throw noCopy()
      return alone(chatOf(found), async () => {
        const row = store.get(id)
        if (!row) throw noCopy()
        if (!(await placeIsThere(row.root))) {
          if (evenWork !== true) throw conflict(AWAY)
          return store.gone(id)
        }
        if (row.state === 'ready') {
          const why = evenWork === true ? null : await lossOf(row)
          if (why !== null && why.message !== evenWork) throw why
          // A message can have come while this looked: its turn waits, and would then work in the project.
          db.read((sqlite) => assertIdle(sqlite, chatOf(row)))
          store.removing(id)
        }
        await discardOrSay(row)
      })
    },
    async setAside(root) {
      const row = store.at(root)
      if (!row) throw noCopy()
      await alone(chatOf(row), async () => {
        if (!store.setAside(row.id) && store.at(root)?.set_aside_at == null)
          throw conflict('A goal still works in this copy. Wait for its end or end it first.')
      })
    },
    async bringPackages(root, { signal, progress }) {
      const found = store.at(root)
      if (!found) throw noCopy()
      return alone(chatOf(found), async () => {
        const row = store.at(root)
        if (row?.state !== 'ready') throw noCopy()
        await assertCopy(row)
        const folder = await projectOf({ ref: row.source_ref })
        if (folder.root !== row.source) throw conflict(MOVED)
        return bringPackages(
          { source: row.source, copy: root },
          { disk, ignored: (names) => git.ignored(folder, names) },
          { signal: AbortSignal.any([signal, ending.signal]), progress },
        )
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
      ending.abort()
      installs.close()
      await ready
      while (underWay.size > 0) await Promise.all(underWay)
    },
  }
}
