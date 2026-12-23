import { readdir, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { makeAgentWorkspace } from '../../workspace/base.ts'
import { checkRoot, type RootPolicy } from '../../workspace/policy.ts'

/** Where a moved agent works. `instead`: this folder, because Score doesn't work in the one it had, or it had none. */
export interface MovedFolder {
  real: string | null
  instead: string | null
}

/**
 * The folder the agent has now, if Score works there; else the one of an earlier stay on Score, else a new private one.
 * `needed`: the engine can't do without one. On Score an agent without a folder has no shell and no file tools.
 */
export async function folderFor(
  {
    policy,
    workspaceBase,
    noteMade,
  }: {
    policy: RootPolicy
    workspaceBase(): string
    /** Told of a folder that is new. */
    noteMade?(folder: string): Promise<void>
  },
  agentId: string,
  { wanted, earlier, needed }: { wanted: string | null; earlier: string | null; needed: boolean },
): Promise<MovedFolder> {
  const accepted = async (folder: string | null) => {
    if (folder === null) return null
    const checked = await checkRoot(folder, policy)
    return checked.ok ? checked.real : null
  }
  const same = await accepted(wanted)
  if (same !== null) return { real: same, instead: null }
  const before = await accepted(earlier)
  if (before !== null) return { real: before, instead: wanted === null ? null : before }
  if (wanted === null && !needed) return { real: null, instead: null }
  const base = workspaceBase()
  const folder = join(base, agentId)
  // An empty one is left from a move that was refused after this step: nobody's work is in it.
  const empty = await readdir(folder).then(
    (names) => names.length === 0,
    () => false,
  )
  const own = empty ? await realpath(folder) : null
  const made = await makeAgentWorkspace(base, agentId, policy, {
    mode: 0o700,
    onlyNew: { own: own === null ? [] : [own] },
  })
  if (own === null) await noteMade?.(made)
  return { real: made, instead: made }
}
