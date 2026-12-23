import { randomUUID } from 'node:crypto'
import type { GitRemote } from '@score/contract'
import { HttpError } from '../../errors.ts'
import type { Sandbox } from '../../runtimes/score/tools/sandbox.ts'
import { nameOf, remoteIn, settingsOf } from './git-parse.ts'
import type { GitRows } from './git-rows.ts'
import {
  createGitAsk,
  inTurn,
  TRANSFER_MAX_BYTES,
  type GitDone,
  type GitFolder,
} from './git-run.ts'
import { createOwnPrograms, type OwnPrograms } from './own-programs.ts'
import { refusalOf } from './refusals.ts'
import { isBranch } from './refs.ts'
import { dropFile, putIn, takeOut } from './transfer-file.ts'

// What a push and a pull do in the folder itself (RT.U4-5), all of it in the box: commits come out as a file, or go in as one.
// Nothing here knows an address as more than a text, and nothing here has the network.

export interface GitTransfer {
  /**
   * The commits of a branch that `known` doesn't cover, as the new file `target` of Score's. `packed` false: there are none, and
   * no file. The branch still has to be at `head`. `there`: the folder knows it at the remote.
   */
  pack(
    folder: GitFolder,
    push: { head: string; branch: string; known: readonly string[]; target: string },
  ): Promise<{ packed: boolean; remote: GitRemote; there: boolean }>
  /** Whether a pull into this branch could work. `tips`: commits the folder says it has. */
  aim(
    folder: GitFolder,
    pull: { head: string | null; branch: string },
  ): Promise<{ tips: readonly string[]; remote: GitRemote }>
  /** Takes the commits of a pull in and moves the branch forward to `id`, or leaves it. `file` null: they are there already. */
  pull(folder: GitFolder, pull: Pulled): Promise<{ moved: boolean }>
  /** Writes down what the remote has now, and for a branch that follows none, that it follows this one. */
  pushed(folder: GitFolder, push: Omit<Pulled, 'file' | 'source'>): Promise<void>
  programs: OwnPrograms
}
interface Pulled {
  id: string
  branch: string
  /** The name of the remote. */
  remote: string
  file: string | null
  /** What the commit is called in the file. */
  source: string
}

const conflict = (message: string) => new HttpError(409, 'conflict', message)
const NO_REMOTE =
  'This folder has no remote, so there is nowhere to push to or pull from. Add one in your own terminal with “git remote add”.'

/** With the password some write into an address: whoever takes it over refuses it. */
function remoteOfFolder({ settings }: GitDone, branch: string): GitRemote {
  // The settings are bytes, and so is the branch in them.
  const found = remoteIn(settingsOf(settings ?? ''), Buffer.from(branch, 'utf8').toString('latin1'))
  if (found === null) throw conflict(NO_REMOTE)
  const name = nameOf(found.name)
  if (name === null || !isBranch(name) || !isBranch(trackingOf(name, branch).slice(13)))
    throw conflict('The remote of this folder has a name that Code can’t use.')
  return { name, address: found.address }
}
const trackingOf = (remote: string, branch: string) => `refs/remotes/${remote}/${branch}`

export function createGitTransfer(deps: {
  sandbox: Pick<Sandbox, 'run'>
  rows: GitRows
  sleep(ms: number): Promise<unknown>
}): GitTransfer {
  const ask = createGitAsk(deps)
  return {
    programs: createOwnPrograms(ask),
    pack: (folder, { head, branch, known, target }) =>
      inTurn(folder, async () => {
        const name = randomUUID()
        const done = await ask(folder, { act: 'pack', head, branch, name, known })
        const packed = done.packed === true
        if (packed) await takeOut(folder.root, name, target, TRANSFER_MAX_BYTES)
        return { packed, remote: remoteOfFolder(done, branch), there: done.there === true }
      }),
    aim: (folder, { head, branch }) =>
      inTurn(folder, async () => {
        const done = await ask(folder, { act: 'aim', head, branch })
        return { tips: done.tips ?? [], remote: remoteOfFolder(done, branch) }
      }),
    pull: (folder, { id, branch, remote, file, source }) =>
      inTurn(folder, async () => {
        const name = randomUUID()
        const tracking = trackingOf(remote, branch)
        try {
          if (file !== null) await putIn(folder.root, name, file)
          const packed = file !== null
          const asked = { act: 'pull', id, branch, name, packed, source, tracking } as const
          const { moved } = await ask(folder, asked)
          if (moved === undefined) throw refusalOf('failed', '', 'pull')
          return { moved }
        } finally {
          await dropFile(folder.root, name)
        }
      }),
    pushed: (folder, { id, branch, remote }) =>
      inTurn(folder, async () => {
        await ask(folder, {
          ...{ act: 'pushed', id, branch, remote, tracking: trackingOf(remote, branch) },
        })
      }),
  }
}
