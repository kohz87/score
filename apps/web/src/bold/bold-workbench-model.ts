import type { AgentSummary, Workbench, WorkbenchComment, WorkbenchFile } from '@score/contract'
import { samePath } from './bold-links.ts'

export type OpenItem =
  | { kind: 'code'; file: WorkbenchFile }
  | { kind: 'screen'; screen: Workbench['screens'][number] }
  | { kind: 'draft'; draft: Workbench['drafts'][number] }

/**
 * What an address (`?work=`, `?file=`) opens: a changed file by its path, a screen by its agent, a draft by its id. A
 * name nothing has opens nothing, never another item; without a name it is the first of that kind.
 */
export function openItem(
  workbench: Workbench,
  work: string | null,
  name: string | null,
): OpenItem | null {
  const files = workbench.files.map((file): OpenItem => ({ kind: 'code', file }))
  const screens = workbench.screens.map((screen): OpenItem => ({ kind: 'screen', screen }))
  const drafts = workbench.drafts.map((draft): OpenItem => ({ kind: 'draft', draft }))
  const all =
    work === 'code'
      ? files
      : work === 'screen'
        ? screens
        : work === 'draft'
          ? drafts
          : [...files, ...screens, ...drafts]
  if (name === null) return all[0] ?? null
  const named = (item: OpenItem) =>
    item.kind === 'code'
      ? samePath(item.file.path, name)
      : item.kind === 'screen'
        ? item.screen.frame.agentId === name
        : item.draft.id === name
  return all.find(named) ?? null
}

export const COMMENT_LABEL: Record<WorkbenchComment['kind'], string> = {
  review: 'Review note',
  approve: 'Approved',
  send_back: 'Sent back',
}

export const commentLine = (comment: WorkbenchComment): number | null => comment.line

export function agentsOfFile(file: WorkbenchFile): string[] {
  return [...new Set([...file.editedBy, ...file.cursors.map((cursor) => cursor.agentId)])].sort()
}

/** The agent a file is said to be by: the one that edited last, else the first author. */
export function fileAgent(file: WorkbenchFile): string | undefined {
  const cursor = [...file.cursors].sort((a, b) => b.at.localeCompare(a.at))[0]
  return cursor?.agentId ?? agentsOfFile(file)[0]
}

export function party(agents: Map<string, AgentSummary>, agentId: string | undefined) {
  return agentId ? agents.get(agentId) : undefined
}

/** The nearest line Score saw, for a cursor whose own line is missing from the file snapshot. */
export function nearestLine(lines: WorkbenchFile['lines'], line: number): number | null {
  let nearest: number | null = null
  for (const candidate of lines) {
    if (
      nearest === null ||
      Math.abs(candidate.n - line) < Math.abs(nearest - line) ||
      (Math.abs(candidate.n - line) === Math.abs(nearest - line) && candidate.n < nearest)
    )
      nearest = candidate.n
  }
  return nearest
}
