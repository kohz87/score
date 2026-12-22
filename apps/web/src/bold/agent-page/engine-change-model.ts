import type { EngineChanged, EngineChangePreview } from '@score/contract'
import { boldRunLink } from '../bold-links.ts'
import type { ChangeableEngine } from './engine-change-queries.ts'

export const ENGINE_NAME: Readonly<Record<ChangeableEngine, string>> = {
  score: 'Score runtime',
  codex: 'Codex',
  hermes: 'Hermes',
}
/** What the select offers. The way back to Hermes is an action of its own. */
export const OFFERED: readonly ChangeableEngine[] = ['score', 'codex']

type Blocker = EngineChangePreview['blockers'][number]
/** What each blocker is, and the page where a person can end it. */
export const BLOCKERS: Readonly<
  Record<Blocker['kind'], { what: string; link: (id: string) => string }>
> = {
  room: { what: 'It is in this room', link: (id) => `/b?room=${encodeURIComponent(id)}` },
  lead: { what: 'It leads this room', link: (id) => `/b?room=${encodeURIComponent(id)}` },
  schedule: { what: 'This runs on a schedule', link: () => '/b/workflows/scheduled' },
  workflow: {
    what: 'It has a step in this workflow',
    link: (id) => `/b/workflows/${encodeURIComponent(id)}`,
  },
  run: { what: 'This isn’t finished', link: boldRunLink },
}

export const RESET_TEXT: Readonly<Record<EngineChanged['reset'][number], string>> = {
  network: 'The network is off again.',
  sandbox: 'Its commands run in Docker again.',
  grants: 'What you allowed for its jobs will be asked again.',
  mcp_servers: 'No connector is ticked any more.',
  access: 'Its access level is the strictest again.',
}
export const FIELD_TEXT: Readonly<Record<EngineChanged['taken'][number]['field'], string>> = {
  name: 'Name',
  role: 'Role',
  workspace: 'Folder',
  instructions: 'Persona and instructions',
}

export const sizeText = ({ bytes, limit }: NonNullable<EngineChangePreview['instructions']>) =>
  `${bytes < 1024 ? `${bytes} bytes` : `${(bytes / 1024).toFixed(1)} KB`} of ${Math.floor(limit / 1024)} KB`
