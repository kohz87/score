import type { AgentSummary, KnowledgeTree, MemoryFolder, MemoryKept } from '@score/contract'
import { folderLabel } from '../knowledge-paths.ts'

// Whose memory a path of Knowledge is (contract §12, Memory), and what a move into or out of one means. The server decides; this
// says it before.

/** One spelling for the names a file system may take for the same file. */
const fold = (path: string) => path.normalize('NFC').toLowerCase()

export const MEMORY = 'Memory'

type Folders = Pick<KnowledgeTree, 'memory'> | undefined

export const isMemoryRoot = (path: string): boolean => fold(path) === fold(MEMORY)

/** The agent's folder a note or folder is in, or is; null for the person's own folders in Memory too. */
export function memoryFolderOf(tree: Folders, path: string): MemoryFolder | null {
  const [top, name] = fold(path).split('/')
  if (top !== fold(MEMORY) || !name) return null
  return tree?.memory.find((folder) => fold(folder.path) === `${top}/${name}`) ?? null
}

/** Whether an agent's folder has it, also one of an agent that is gone. Until the folders are known, its place decides. */
export const isMemory = (tree: Folders, path: string): boolean =>
  tree ? memoryFolderOf(tree, path) !== null : fold(path).startsWith(`${fold(MEMORY)}/`)

export interface Reader {
  agentId: string
  name: string
}

/** What the person calls the agent now; the folder keeps the name it was given. */
export const agentName = (agents: readonly AgentSummary[], agentId: string): string =>
  agents.find((agent) => agent.id === agentId)?.name ?? agentId

/** The agent who reads this beside the person; null for nobody. */
export function readerOf(
  tree: Pick<KnowledgeTree, 'memory'> | undefined,
  agents: readonly AgentSummary[],
  path: string,
): Reader | null {
  const folder = memoryFolderOf(tree, path)
  return folder && !folder.left
    ? { agentId: folder.agentId, name: agentName(agents, folder.agentId) }
    : null
}

/** `private`: who sees it changes to the person and that agent, or the person alone. `shared`: to every agent. */
export type Crossing = { kind: 'private'; reader: Reader | null } | { kind: 'shared' }

/** Null when the same people see it at both places. */
export function crossing(
  tree: Pick<KnowledgeTree, 'memory'> | undefined,
  agents: readonly AgentSummary[],
  from: string,
  to: string,
): Crossing | null {
  if (!isMemory(tree, to)) return isMemory(tree, from) ? { kind: 'shared' } : null
  const reader = readerOf(tree, agents, to)
  const same = isMemory(tree, from) && readerOf(tree, agents, from)?.agentId === reader?.agentId
  return same ? null : { kind: 'private', reader }
}

/** Before the move. */
export const crossingAhead = (change: Crossing): string =>
  change.kind === 'shared'
    ? 'Agents can read it there, and change it only when you allow that. From then on Git keeps every version of it.'
    : change.reader
      ? `Only you and ${change.reader.name} will see it there. For other agents it is gone, and links to it too.`
      : 'Only you will see it there. For agents it is gone, and links to it too.'

/** After it. */
export const crossingDone = (change: Crossing): string =>
  change.kind === 'shared'
    ? 'Moved. Every agent can read it now.'
    : change.reader
      ? `Moved. Only you and ${change.reader.name} see it now.`
      : 'Moved. Only you see it now.'

/** What Git still has of a note, for the question before it is forgotten or becomes memory. Null: nothing. */
export const gitWords = (git: MemoryKept['git']): string | null =>
  git === 'no'
    ? null
    : `An older copy ${git === 'yes' ? 'stays' : 'may still be'} in the Git history of your notes folder. Score never changes that history.`

/** Whether something can go into that folder: an agent's takes notes only, while the agent is there. */
export function memoryTakes(
  tree: Pick<KnowledgeTree, 'memory'> | undefined,
  item: { path: string; kind: 'folder' | 'note' | 'document' },
  folder: string,
): boolean {
  if (item.kind === 'folder' && (isMemoryRoot(item.path) || isMemory(tree, item.path))) return false
  if (!isMemory(tree, folder)) return true
  return item.kind === 'note' && memoryFolderOf(tree, folder)?.left === false
}

/** "Memory / builder": the folder as the person reads it, an agent's by the name it has now. */
export function placeLabel(
  tree: Pick<KnowledgeTree, 'memory'> | undefined,
  agents: readonly AgentSummary[],
  folder: string,
): string {
  const reader = readerOf(tree, agents, folder)
  if (!reader) return folderLabel(folder)
  const [top, , ...rest] = folder.split('/')
  return [top, reader.name, ...rest].join(' / ')
}

/** The folders a note can be moved to, those of agents with their names. */
export function movePlaces(
  tree: KnowledgeTree | undefined,
  agents: readonly AgentSummary[],
  current: string,
  notes: boolean,
): { path: string; label: string }[] {
  const plain = (tree?.folders ?? []).filter((path) => !isMemoryRoot(path) && !isMemory(tree, path))
  const memory = notes ? (tree?.memory ?? []).filter(({ left }) => !left) : []
  const paths = new Set([...plain.sort((a, b) => a.localeCompare(b))])
  for (const { path } of memory) paths.add(path)
  if (current !== '') paths.add(current)
  return [...paths].map((path) => ({ path, label: placeLabel(tree, agents, path) }))
}
