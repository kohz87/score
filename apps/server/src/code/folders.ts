import { constants } from 'node:fs'
import { access, lstat, readdir } from 'node:fs/promises'
import path from 'node:path'
import {
  FolderRefSchema,
  type CodeFolder,
  type FolderRef,
  type SandboxStatus,
} from '@score/contract'
import type { ScoreDb } from '../db/index.ts'
import { listSharedWorkspaces, projectFolder } from '../domain/workspaces.ts'
import { isOwnEngine } from '../engines/engine-of.ts'
import type { EnginePort } from '../engines/registry.ts'
import { HttpError } from '../errors.ts'
import { folderKey, type AgentWorkspaces } from '../workspace/agent-workspace.ts'
import { WorkspaceError, type RootPolicy } from '../workspace/policy.ts'
import { Workspace, type WriteEvent } from '../workspace/workspace.ts'

// The folders of Code (RT.U4-2): an agent's own, or a project. Both are opened by `openFiles` and by nothing else, with one
// policy, so what holds for one holds for the other.

export interface OpenFiles {
  workspace: Workspace
  /** The real path. */
  root: string
  /** What commands, comments and asks hang on: two refs of one folder have the same. */
  key: string
}
export interface OpenFolder extends OpenFiles {
  ref: FolderRef
  name: string
  git: CodeFolder['git']
  box: CodeFolder['box']
}
/** Why a folder isn't opened: a sentence, and how a route answers. */
export interface ClosedFolder {
  reason: string
  status: number
  code: string
}
export const isClosed = <T extends object>(folder: T | ClosedFolder): folder is ClosedFolder =>
  'reason' in folder

export interface CodeFolders {
  /** What the file routes need. `onWrite` is told of each change with the folder's key. */
  openFiles(
    ref: FolderRef,
    onWrite?: (event: WriteEvent, key: string) => void,
  ): Promise<OpenFiles | ClosedFolder>
  /** With the name, Git and the box. Looking at the box can take a while when Docker doesn't answer. */
  openFolder(ref: FolderRef): Promise<OpenFolder | ClosedFolder>
  /** What a person calls it: its agent's name, or the project's. */
  nameOf(ref: FolderRef): Promise<string>
  /** The agents' folders, then the projects. One that can't be opened is in it too, with the reason. */
  list(): Promise<CodeFolder[]>
  /**
   * Every ref that was last seen to be this folder: a key, or the folder of a ref. The first time it looks at all there are,
   * for a page can be open since before Score started.
   */
  sameFolder(keyOrRef: string): Promise<FolderRef[]>
}

export interface CodeFoldersDeps {
  db: ScoreDb
  port: EnginePort
  agents: AgentWorkspaces
  policy: RootPolicy
  /** Whether commands can run in Docker here (`ScoreSandboxes.status().docker`). */
  docker(): Promise<SandboxStatus['docker']>
}

const idOf = (ref: FolderRef): string => ref.slice(ref.indexOf(':') + 1)
const NO_BOX = 'Docker isn’t ready on this computer.'
const IS_LINK =
  'This folder is a link to another place now, so Score doesn’t open it. Choose that place itself as the folder.'

const closed = (status: number, code: string, reason: string): ClosedFolder => ({
  ...{ status, code, reason },
})
/** An expected refusal as a sentence; anything else is thrown on. */
function closedBy(error: unknown): ClosedFolder {
  if (error instanceof HttpError || error instanceof WorkspaceError)
    return closed(error.status, error.code, error.message)
  throw error
}

export function createCodeFolders(deps: CodeFoldersDeps): CodeFolders {
  const { db, port, agents, policy } = deps
  /** What each ref was last seen to be; null when it couldn't be opened and never could. */
  const known = new Map<FolderRef, string | null>()
  let filled: Promise<unknown> | undefined

  /** Where the folder of a ref is, not yet checked. */
  async function placeOf(ref: FolderRef): Promise<{ root: string } | ClosedFolder> {
    const id = idOf(ref)
    if (ref.startsWith('agent:')) {
      const { root, reason } = await agents.info(id)
      return root === null
        ? closed(409, 'workspace_unavailable', reason ?? 'The workspace is unavailable.')
        : { root }
    }
    const project = db.read((sqlite) => projectFolder(sqlite, id))
    return project === null
      ? closed(404, 'not_found', 'Couldn’t find that project. It may have been removed.')
      : { root: project.path }
  }

  const openFiles: CodeFolders['openFiles'] = async (ref, onWrite) => {
    if (!known.has(ref)) known.set(ref, null)
    try {
      const place = await placeOf(ref)
      if (isClosed(place)) return place
      let key = ''
      const workspace = await Workspace.open(place.root, policy, (event) => onWrite?.(event, key))
      const { root } = workspace
      // An agent's root is resolved at each use, a project's when the person added it: by now it can be a link.
      if (root !== place.root) return closed(409, 'workspace_unavailable', IS_LINK)
      key = folderKey(root)
      known.set(ref, key)
      return { workspace, root, key }
    } catch (error) {
      return closedBy(error)
    }
  }

  /** Whether Score keeps the folder of this ref itself. To ask another program for it at every step would be too much. */
  function isInDatabase(ref: FolderRef): boolean {
    if (ref.startsWith('project:')) return true
    const engine = port.engines.engineOf(idOf(ref))
    return engine === null || isOwnEngine(engine)
  }

  async function boxNow(): Promise<CodeFolder['box']> {
    const { ready, reason } = await deps.docker()
    return ready ? { state: 'ready', reason: null } : { state: 'off', reason: reason || NO_BOX }
  }

  /** Every ref there is, with its name. An agent whose id no ref can hold is left out. */
  async function all(): Promise<{ ref: FolderRef; name: string }[]> {
    const team = (await port.engines.listAgents()).map(({ id, name }) => ({
      ...{ ref: `agent:${id}`, name },
    }))
    const projects = db
      .read((sqlite) => listSharedWorkspaces(sqlite))
      .map(({ id, name }) => ({ ref: `project:${id}`, name }))
    return [...team, ...projects].filter(({ ref }) => FolderRefSchema.safeParse(ref).success)
  }

  async function nameOf(ref: FolderRef): Promise<string> {
    const id = idOf(ref)
    if (ref.startsWith('project:'))
      return db.read((sqlite) => projectFolder(sqlite, id))?.name ?? id
    // Hermes may not answer; the folder of another engine's agent opens all the same.
    const team = await port.engines.listAgents().catch(() => [])
    return team.find((agent) => agent.id === id)?.name ?? id
  }

  return {
    openFiles,
    nameOf,
    async openFolder(ref) {
      const files = await openFiles(ref)
      if (isClosed(files)) return files
      const [name, git, box] = await Promise.all([nameOf(ref), gitOf(files.root), boxNow()])
      return { ...files, ref, name, git, box }
    },
    async list() {
      const [refs, box] = await Promise.all([all(), boxNow()])
      const folders = await Promise.all(
        refs.map(async ({ ref, name }): Promise<CodeFolder> => {
          const files = await openFiles(ref)
          if (isClosed(files)) {
            const git = { state: 'refused' as const, reason: files.reason }
            return { ref, name, root: null, git, box, writable: false }
          }
          const [git, writable] = await Promise.all([gitOf(files.root), canWrite(files.root)])
          return { ref, name, root: files.root, git, box, writable }
        }),
      )
      filled ??= Promise.resolve()
      return folders
    },
    async sameFolder(keyOrRef) {
      // When the team can't be read, those seen so far have to do, and the next one looks again.
      filled ??= all()
        .then((refs) => Promise.all(refs.map(({ ref }) => openFiles(ref))))
        .catch(() => (filled = undefined))
      await filled
      const isRef = keyOrRef.includes(':')
      if (isRef && (!known.has(keyOrRef) || isInDatabase(keyOrRef))) await openFiles(keyOrRef)
      const key = isRef ? (known.get(keyOrRef) ?? null) : keyOrRef
      return [...known].flatMap(([ref, its]) => (key !== null && its === key ? [ref] : []))
    },
  }
}

/** Whether Score itself, and so whoever works as it, may write there. */
export const canWrite = (root: string): Promise<boolean> =>
  access(root, constants.W_OK).then(
    () => true,
    () => false,
  )

/** Whether Git works in this folder. Only `.git` itself is looked at: nothing in it is read, and no link is followed. */
export async function gitOf(root: string): Promise<CodeFolder['git']> {
  let found
  try {
    found = await lstat(path.join(root, '.git'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      return { state: 'none', reason: 'This folder has no Git repository.' }
    return { state: 'refused', reason: 'Score can’t read the Git repository of this folder.' }
  }
  if (found.isSymbolicLink() || found.isFile())
    return {
      state: 'linked',
      reason:
        'The Git repository of this folder lies in another place, so Git doesn’t work here. The files do.',
    }
  if (!found.isDirectory())
    return { state: 'refused', reason: 'The “.git” in this folder isn’t a Git repository.' }
  if (typeof process.getuid === 'function' && found.uid !== process.getuid())
    return {
      state: 'refused',
      reason: 'The Git repository of this folder belongs to another user of this computer.',
    }
  return { state: 'ok', reason: null }
}

/**
 * Whether the repository has checks (hooks) of its own. The box can't tell: it shows an empty folder there. Only names are
 * looked at; those Git makes itself end in `.sample`.
 */
export async function gitHooks(root: string): Promise<boolean> {
  const folder = path.join(root, '.git', 'hooks')
  try {
    if (!(await lstat(folder)).isDirectory()) return false
    return (await readdir(folder)).some((name) => !name.endsWith('.sample'))
  } catch {
    return false
  }
}
