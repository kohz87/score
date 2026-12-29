import type { ScoreDb } from '../../db/index.ts'
import type { CheckSpawner } from '../../runtimes/check/spawn-check.ts'
import type { Disk } from '../../runtimes/score/sandbox/disk-guard.ts'
import type { RootPolicy } from '../../workspace/policy.ts'
import type { CodeFolders } from '../folders.ts'
import type { CopyGit, ProjectNow } from './copy-git.ts'
import type { Loss } from './copy-loss.ts'
import type { Chat, CopyRow, InstallEnd } from './copy-store.ts'
import type { LeftOut } from './left-out.ts'
import type { PackagesEnd, PackagesWay } from './packages.ts'

// What `work-copies.ts` does and needs.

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
  /** What is only there, or why nobody can tell; and what becomes of it (decision 259). */
  lost(id: string): Promise<Loss>
  /** What is in it is kept for 30 days in Score's data folder. `evenWork`: the person was told what is only there and said yes. A text is `seen` of what they were told: only that may go. */
  remove(id: string, options?: { evenWork?: boolean | string }): Promise<void>
  /** Files that came along for a goal, or lie above the copy, and are others by now: they are kept too. What the person is told; null: none. */
  keepChanged(id: string, names: { theirs: string[]; wanted: string[] }): Promise<string | null>
  /** The chat's next job gets a new copy, and this one stays as it is. */
  setAside(root: string): Promise<void>
  /** The project's installed packages go into the copy at `root`, where it has none. Rejects when `signal` ends it (decision 253). */
  bringPackages(root: string, way: PackagesWay): Promise<PackagesEnd>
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
  /** So many bytes of a copy that is removed are kept at most. */
  keepMax?: number
  clock(): number
  onError(this: void, error: unknown): void
  /** Starts the turns that waited for a copy. */
  kick(this: void): void
}
