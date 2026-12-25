import type {
  AgentSummary,
  CodingPermission,
  EngineChanged,
  EngineChangePreview,
} from '@score/contract'
import { boldOneToOneLink, boldRunLink, boldTaskLink } from '../bold-links.ts'
import type { ChangeableEngine } from './engine-change-queries.ts'
import { agentEngine } from './engine-sections.ts'

export const ENGINE_NAME: Readonly<Record<ChangeableEngine, string>> = {
  score: 'Score runtime',
  codex: 'Codex',
  hermes: 'Hermes',
}
/** What the select offers. The way back to Hermes is an action of its own. */
export const OFFERED: readonly ChangeableEngine[] = ['score', 'codex']

/** The engine an agent can change from, or null: its engine is one of the two that can be changed between. */
export function changeableEngine(
  agent: Pick<AgentSummary, 'engine' | 'runtime'>,
): ChangeableEngine | null {
  const engine = agentEngine(agent)
  return OFFERED.find((name) => name === engine) ?? null
}

type Blocker = EngineChangePreview['blockers'][number]
/** What each blocker is. */
export const BLOCKERS: Readonly<Record<Blocker['kind'], string>> = {
  room: 'It is in this room',
  lead: 'It leads this',
  schedule: 'This runs on a schedule',
  workflow: 'It has a step in this workflow',
  task: 'This task is given to it',
  run: 'This isn’t finished',
}
/** The page where a person can end it; null when no page shows it. */
export function blockerLink({ id, target }: Blocker, agentId: string): string | null {
  switch (target) {
    case 'room':
      return `/b?room=${encodeURIComponent(id)}`
    case 'direct':
      return boldOneToOneLink(agentId)
    case 'run':
      return boldRunLink(id)
    case 'workflow':
      return `/b/workflows/${encodeURIComponent(id)}`
    case 'schedule':
      return '/b/workflows/scheduled'
    case 'task':
      return boldTaskLink(id)
    case null:
      return null
  }
}

/** The access levels of a coding program, as the dialog says them. */
export const ACCESS: Readonly<Record<CodingPermission, string>> = {
  'read-only': 'only read',
  'workspace-write': 'change files in its folder',
  full: 'do anything your own account can',
}

export const RESET_TEXT: Readonly<Record<EngineChanged['reset'][number], string>> = {
  network: 'The network is off again.',
  sandbox: 'Its commands run in Docker again.',
  grants: 'What you allowed for its jobs will be asked again.',
  mcp_servers: 'No connector is ticked any more.',
  access: 'Its access level is the strictest again.',
}
export const SCREEN_OFF_TEXT = 'Its screen and browser are off again.'
export const FIELD_TEXT: Readonly<Record<EngineChanged['taken'][number]['field'], string>> = {
  name: 'Name',
  role: 'Role',
  workspace: 'Folder',
  instructions: 'Persona and instructions',
}

export const sizeText = ({ bytes, limit }: NonNullable<EngineChangePreview['instructions']>) =>
  `${bytes < 1024 ? `${bytes} bytes` : `${(bytes / 1024).toFixed(1)} KB`} of ${Math.floor(limit / 1024)} KB`
