import { PROFILE_IMPORT_MAX_BYTES, type AgentStyle, type RunsOn } from '@score/contract'
import type { WorksOnChoice } from './bold-add-agent.ts'
import { DIRECT_ONLY, isDirectOnly } from './direct-only.ts'

export type From = 'new' | 'import' | 'coding' | 'score'

export type AddedAgent = {
  id: string
  name: string
  style: AgentStyle
  detail: string
  another: boolean
  runs?: RunsOutcome
  /** A Score agent's folder, or why it has none although one was to be made. */
  folder?: { path: string } | { problem: string }
}

export type RunsOutcome =
  { kind: 'saved'; runsOn: RunsOn } | { kind: 'local' } | { kind: 'failed'; reason: string }

export type Runs = {
  backend: WorksOnChoice['backend']
  sshHost: string
  sshUser: string
  sshPort: string
  sshKey: string
}

/** Score's own engine, as an agent of it would name it. */
export const SCORE_ENGINE = { runtime: 'score', engine: 'score' } as const

export const fromLabels: { value: From; label: string; note?: string; ofHermes?: true }[] = [
  { value: 'new', label: 'New agent', ofHermes: true },
  { value: 'import', label: 'Bring in a Hermes profile', ofHermes: true },
  { value: 'coding', label: 'A coding tool' },
  {
    value: 'score',
    label: 'Score runtime',
    ...(isDirectOnly(SCORE_ENGINE) && { note: DIRECT_ONLY }),
  },
]

export const worksOnLabels: { value: WorksOnChoice['backend']; label: string }[] = [
  { value: 'local', label: 'This machine as you' },
  { value: 'docker', label: 'Docker (partly separated)' },
  { value: 'ssh', label: 'Another machine over SSH' },
]

export const separatedLabels: Record<RunsOn['separated'], string> = {
  no: 'Not separated',
  partly: 'Partly separated',
  unknown: 'Separation not known',
}

export const importMax = `${Math.round(PROFILE_IMPORT_MAX_BYTES / (1024 * 1024))} MB`
