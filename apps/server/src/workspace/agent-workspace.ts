import { rootPolicyFor, type RootPolicyConfig } from './root-policy.ts'
import type { WorkspaceInfo } from '@score/contract'
import { folderAlias } from '../engines/engine-of.ts'
import { HttpError } from '../errors.ts'
import type { EnginePort } from '../engines/registry.ts'
import { checkRoot, type RootPolicy } from './policy.ts'
import { Workspace, type WriteEvent } from './workspace.ts'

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
}

// The agent's working folder comes from the adapter; every path rule lives in ./workspace.ts. Shared by the
// Workspace routes and by chat attachments, so both apply the same root checks.
export function createAgentWorkspaces(
  port: EnginePort,
  config: RootPolicyConfig,
  policy: RootPolicy = rootPolicyFor(config),
): AgentWorkspaces {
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
    return Workspace.open(state.root, policy, onWrite)
  }
  return { info, open, alias: (agentId) => folderAlias(port.engines.engineOf(agentId)) }
}
