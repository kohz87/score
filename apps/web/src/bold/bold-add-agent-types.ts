import {
  PROFILE_IMPORT_MAX_BYTES,
  type AgentStyle,
  type RunsOn,
  type SwitchedCodingRuntime,
} from '@score/contract'
import type { WorksOnChoice } from './bold-add-agent.ts'

/** A coding program on this computer, which signs in itself. */
export type NewProgram = 'codex' | SwitchedCodingRuntime
/** What a new agent can run on. Hermes only while there is one, and a switched program only while it is on. */
export type NewEngine = 'score' | 'hermes' | NewProgram

export const ENGINES: readonly {
  value: NewEngine
  label: string
  ofHermes?: true
}[] = [
  { value: 'score', label: 'Score runtime' },
  { value: 'codex', label: 'Codex' },
  { value: 'hermes', label: 'Hermes', ofHermes: true },
]

export type AddedAgent = {
  id: string
  name: string
  style: AgentStyle
  /** Said once more on its page, in the quiet notice. */
  note?: string
  /** The agent is there, but something about it has to be read: the dialog stays and says it. */
  trouble?: { text: string; where?: true }
}

/** Why the form wasn't taken, and the field it is about. */
export type AddProblem = {
  field: 'id' | 'model' | 'folder' | 'password' | 'form'
  text: string
  setPassword?: true
}

/** The part of the form that differs by engine, as the form itself needs it. */
export interface EngineDraft {
  busy: boolean
  /** Nothing is missing any more, so it can be sent. */
  ready: boolean
  /** Something under More options needs the person. */
  needsOptions: boolean
  problem: AddProblem | null
  /** The answer to the same request was lost: sending it again finds the agent, so its name isn't "taken". */
  askedBefore?: boolean
  send: () => void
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
export const LOCAL_RUNS: Runs = {
  backend: 'local',
  sshHost: '',
  sshUser: '',
  sshPort: '',
  sshKey: '',
}

/** Score's own engine, as an agent of it would name it. */
export const SCORE_ENGINE = { runtime: 'score', engine: 'score' } as const

export const worksOnLabels: { value: WorksOnChoice['backend']; label: string }[] = [
  { value: 'local', label: 'This machine as you' },
  { value: 'docker', label: 'Docker (partly separated)' },
  { value: 'ssh', label: 'Another machine over SSH' },
]

const separatedLabels: Record<RunsOn['separated'], string> = {
  no: 'Not separated',
  partly: 'Partly separated',
  unknown: 'Separation not known',
}
const backendLabels: Record<string, string> = {
  docker: 'Docker',
  ssh: 'Another machine over SSH',
  local: 'This machine as you',
}

/** What came of the place a Hermes agent was to run in: a note for its page, or a trouble that has to be read. */
export function runsResult(runs: RunsOutcome): Pick<AddedAgent, 'note' | 'trouble'> {
  if (runs.kind === 'local') return {}
  if (runs.kind === 'failed')
    return { trouble: { text: `Runs on this machine as you: ${runs.reason}`, where: true } }
  const { backend, raw, separated, notes } = runs.runsOn
  const place = backendLabels[backend] ?? `Another backend (${raw ?? 'unknown'})`
  return {
    note: `${place} · ${separatedLabels[separated]}${notes[0] ? `: ${notes[0]}` : ''}`,
  }
}

export const importMax = `${Math.round(PROFILE_IMPORT_MAX_BYTES / (1024 * 1024))} MB`
