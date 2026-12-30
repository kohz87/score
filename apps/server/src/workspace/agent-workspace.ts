import { createHash } from 'node:crypto'
import { rootPolicyFor, type RootPolicyConfig } from './root-policy.ts'
import type { WorkspaceInfo } from '@score/contract'
import { folderAlias } from '../engines/engine-of.ts'
import { HttpError } from '../errors.ts'
import type { EnginePort } from '../engines/registry.ts'
import { checkRoot, type RootPolicy } from './policy.ts'
import { Workspace, type WriteEvent } from './workspace.ts'

/** One folder on the disk, whoever's it is and however it was reached: the hash of its real path. */
export const folderKey = (real: string): string => createHash('sha256').update(real).digest('hex')

export interface AgentWorkspaces {
  info(agentId: string): Promise<WorkspaceInfo & { cwd: string | null }>
  /** What the agent calls its folder (`/workspace` in a sandbox), or null. */
  alias(agentId: string): string | null
  /**
   * Opens the agent's workspace; throws 409 `workspace_unavailable` with the reason when it has none. `checkRoot` sees
   * the resolved root first (the Workspace routes refuse a root that changed since the page showed it).
   */
  open(
    agentId: string,
    onWrite?: (event: WriteEvent) => void,
    checkRoot?: (root: string) => void,
  ): Promise<Workspace>
  /** Another folder that Score itself knows an agent works in, by the same rules. Never a path that somebody sent. */
  openFolder(path: string, onWrite?: (event: WriteEvent) => void): Promise<Workspace>
  /**
   * The folder by its name in the contract (`WorkFolderSchema`), and the workspace of the agent when that is the one meant. It throws
   * 409 for a name Score doesn't know: never a file of the same name from the agent's own folder instead (NEW RF-5).
   * `full`: the path that is looked for, which can tell the folder of an old message (NEW RF-15).
   */
  openNamed(agentId: string, folder: string, full?: string): Promise<Workspace>
  /** Told of the root after each change made through `open`, whoever opened it. Answers with how to stop that. */
  onChange(listener: (root: string) => void): () => void
}

// The agent's working folder comes from the adapter; every path rule lives in ./workspace.ts. Shared by the
// Workspace routes and by chat attachments, so both apply the same root checks.
export function createAgentWorkspaces(
  port: EnginePort,
  config: RootPolicyConfig,
  policy: RootPolicy = rootPolicyFor(config),
  /** `domain/run-place.ts`; left out: no other folder is known. */
  named: (
    agentId: string,
    folder: string,
    full?: string,
  ) => { own: true } | { path: string } | null = () => null,
): AgentWorkspaces {
  const listeners = new Set<(root: string) => void>()

  async function info(agentId: string): Promise<WorkspaceInfo & { cwd: string | null }> {
    const { cwd, backend } = await port.engines.workspaceOf(agentId)
    if (backend !== null && backend.trim() !== '' && backend.trim().toLowerCase() !== 'local')
      return {
        root: null,
        available: false,
        reason: `This agent works on a remote terminal (${backend.replace(/[^\w.-]/g, '').slice(0, 40)}), so its files aren’t on this machine.`,
        cwd,
      }
    if (cwd === null || cwd.trim() === '' || cwd.trim() === '.')
      return {
        root: null,
        available: false,
        reason: 'No workspace folder is set for this agent.',
        cwd,
      }
    const checked = await checkRoot(cwd, policy)
    if (!checked.ok) return { root: null, available: false, reason: checked.reason, cwd }
    return { root: checked.real, available: true, reason: null, cwd }
  }

  async function open(
    agentId: string,
    onWrite?: (event: WriteEvent) => void,
    checkResolved?: (root: string) => void,
  ): Promise<Workspace> {
    const state = await info(agentId)
    if (!state.available || state.root === null)
      throw new HttpError(
        409,
        'workspace_unavailable',
        state.reason ?? 'The workspace is unavailable.',
      )
    checkResolved?.(state.root)
    return openFolder(state.root, onWrite)
  }
  const openFolder: AgentWorkspaces['openFolder'] = async (path, onWrite) => {
    const workspace: Workspace = await Workspace.open(path, policy, (event) => {
      onWrite?.(event)
      for (const listener of listeners) listener(workspace.root)
    })
    return workspace
  }
  return {
    info,
    open,
    openFolder,
    async openNamed(agentId, folder, full) {
      const place = named(agentId, folder, full)
      if (place !== null && 'own' in place) return open(agentId)
      const workspace = place && (await openFolder(place.path))
      // The real path was written down: a link that stands there now leads to other files (NEW RF-12).
      if (workspace?.root !== place?.path || !workspace)
        throw new HttpError(
          409,
          'workspace_unavailable',
          'Score can’t find the folder this was made in any more.',
        )
      return workspace
    },
    alias: (agentId) => folderAlias(port.engines.engineOf(agentId)),
    onChange(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}

/** Where the agent's own files are, as they were written down and as they really are; empty when Score can't tell. */
export async function foldersOf(workspaces: AgentWorkspaces, agentId: string): Promise<string[]> {
  const info = await workspaces.info(agentId)
  if (!info.available) return []
  const folders = [info.root, info.cwd, workspaces.alias(agentId)]
  return folders.filter((one): one is string => one?.startsWith('/') === true)
}
