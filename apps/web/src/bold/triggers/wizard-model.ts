import {
  ENGINE_CAPABILITIES,
  type AgentSummary,
  type ReportBack,
  type Trigger,
  type TriggerMapping,
} from '@score/contract'
import type { TriggerCreateRequest } from '../trigger-queries.ts'
import { ApiError } from '../../data/api.ts'
import { failure } from '../../routes/settings/TerminalCommand.tsx'
import type { TeamChoice } from '../room/team-choice.tsx'
import { canTalkTo, onTeam } from '../bold-agents.ts'
import { pairingProblem } from '../bold-errors.ts'
import type { MappingSlot } from '../trigger-model.ts'

export type ReportMode = ReportBack['mode']

export type Wizard = {
  mode: 'create' | 'edit'
  step: 1 | 2 | 3 | 4
  triggerId: string | null
  url: string | null
  name: string
  app: string
  mapping: Record<MappingSlot, string>
  template: string
  reportMode: ReportMode
  /** Who gets the calls: what `agentId` or `teamRoomId` says. The other keeps what was chosen before. */
  to: 'agent' | 'team'
  agentId: string | null
  /** null = the first team room. */
  teamRoomId: string | null
  closeWhenAnswered: boolean
  tool: string
  args: string
  sample: unknown | null
  activeSlot: MappingSlot
  problem: string
  busy: boolean
}

export type Secret = { triggerId: string; name: string; value: string }
export const CONFIRM_TITLE: Record<'rotate' | 'delete' | 'unfinished', string> = {
  rotate: 'Rotate the secret?',
  delete: 'Delete this trigger?',
  unfinished: 'Keep this unfinished trigger?',
}

export type Confirmation = {
  /** `unfinished`: the wizard closed after its address went live but before the mapping was saved. */
  kind: 'rotate' | 'delete' | 'unfinished'
  trigger: Pick<Trigger, 'id' | 'name'>
}

export const STEPS = ['Set up', 'Test call', 'Map fields', 'Report back'] as const
const DEFAULT_ARGS = '{\n  "id": "{{source.ref}}"\n}'

function slotsOf(mapping: TriggerMapping): Record<MappingSlot, string> {
  return {
    ref: mapping.ref,
    title: mapping.title ?? '',
    link: mapping.link ?? '',
    details: mapping.details ?? '',
  }
}

export function blankWizard(): Wizard {
  return {
    mode: 'create',
    step: 1,
    triggerId: null,
    url: null,
    name: '',
    app: '',
    mapping: { ref: '', title: '', link: '', details: '' },
    template: '',
    reportMode: 'off',
    to: 'team',
    agentId: null,
    teamRoomId: null,
    closeWhenAnswered: false,
    tool: '',
    args: DEFAULT_ARGS,
    sample: null,
    activeSlot: 'ref',
    problem: '',
    busy: false,
  }
}

export function editWizard(trigger: Trigger): Wizard {
  return {
    mode: 'edit',
    // A trigger whose calls are refused opens where somebody else can be chosen.
    step: trigger.problem ? 1 : 3,
    triggerId: trigger.id,
    url: trigger.url,
    name: trigger.name,
    app: trigger.app,
    mapping: slotsOf(trigger.mapping),
    template: trigger.template,
    reportMode: trigger.reportBack.mode,
    to: trigger.agentId === null ? 'team' : 'agent',
    agentId: trigger.agentId,
    teamRoomId: trigger.teamRoomId,
    closeWhenAnswered: trigger.closeWhenAnswered,
    tool: trigger.reportBack.mode === 'off' ? '' : trigger.reportBack.tool,
    args: trigger.reportBack.mode === 'off' ? DEFAULT_ARGS : trigger.reportBack.args,
    sample: trigger.sample,
    activeSlot: 'ref',
    problem: '',
    busy: false,
  }
}

export function reportBackOf(wizard: Wizard): ReportBack {
  if (wizard.reportMode === 'off') return { mode: 'off' }
  return {
    mode: wizard.reportMode,
    tool: wizard.tool.trim(),
    args: wizard.args,
  }
}

/** The agents a trigger may go to. `left`: how many more are here but work for the person only. */
export interface AgentChoice {
  offered: AgentSummary[]
  left: number
}
export function agentChoice(agents: readonly AgentSummary[]): AgentChoice {
  const here = agents.filter((agent) => onTeam(agent) && canTalkTo(agent) && agent.engine)
  const offered = here.filter((agent) => ENGINE_CAPABILITIES[agent.engine!].outside)
  return { offered, left: here.length - offered.length }
}
export const NOT_OFFERED =
  'Claude Code and Antigravity agents work for you only, so other apps can’t start their work.'

type Target = { agentId: string } | { teamRoomId: string | null }
const targetOf = ({ to, agentId, teamRoomId }: Wizard): Target =>
  to === 'agent' && agentId !== null ? { agentId } : { teamRoomId }
/** What the change says about who gets it: nothing when that stays, so one whose agent is gone can still be renamed. */
export function targetChange(wizard: Wizard, stored: Trigger | undefined): Partial<Target> {
  const same =
    stored !== undefined &&
    (wizard.to === 'agent'
      ? stored.agentId === wizard.agentId
      : stored.agentId === null && stored.teamRoomId === wizard.teamRoomId)
  return same ? {} : targetOf(wizard)
}
export const targetChosen = (wizard: Wizard, teams: TeamChoice, agents: AgentChoice): boolean =>
  wizard.to === 'agent'
    ? agents.offered.some((agent) => agent.id === wizard.agentId)
    : wizard.teamRoomId === null || teams.teams.some((team) => team.id === wizard.teamRoomId)
/** The name of whoever gets the calls; null when it isn't known here (any more). */
export function targetName(wizard: Wizard, teams: TeamChoice, agents: AgentChoice): string | null {
  if (wizard.to === 'agent')
    return agents.offered.find((agent) => agent.id === wizard.agentId)?.name ?? null
  if (!teams.several) return 'the team room'
  return (teams.teams.find((team) => team.id === wizard.teamRoomId) ?? teams.teams[0])?.name ?? null
}
/** Score sees that a report was sent only in its own record of the tool call, and coding programs leave none. */
export function canReport(wizard: Wizard, agents: AgentChoice): boolean {
  if (wizard.to === 'team') return true
  const engine = agents.offered.find((agent) => agent.id === wizard.agentId)?.engine
  return !engine || ENGINE_CAPABILITIES[engine].lead
}

/** The contract has no draft trigger: this safe starting call exists only to make the address and test call. */
export function createRequestOf(wizard: Wizard): TriggerCreateRequest {
  return {
    name: wizard.name.trim(),
    app: wizard.app.trim(),
    mapping: { ref: 'id' },
    template: 'A call from the app started a job.',
    reportBack: { mode: 'off' },
    // The first team needs no word.
    ...(wizard.to === 'team' && wizard.teamRoomId === null ? {} : targetOf(wizard)),
    ...(wizard.closeWhenAnswered ? { closeWhenAnswered: true } : {}),
  }
}

/** The team a trigger starts jobs in, named only when several exist and it isn't the first. */
export function teamNameOf(trigger: Trigger, teams: TeamChoice): string | null {
  if (!teams.several || trigger.teamRoomId === null) return null
  return teams.teams.find((team) => team.id === trigger.teamRoomId)?.name ?? null
}

export function plainProblem(error: unknown, action: string): string {
  const pairing = pairingProblem(error)
  if (pairing) return pairing
  if (error instanceof ApiError) {
    if (error.code === 'bad_template')
      return 'The report-back arguments must be JSON, and every {{…}} must be inside a quoted string.'
    if (error.code === 'not_found') return 'That trigger no longer exists.'
    if (error.code === 'gone') return 'That trigger was deleted.'
  }
  return failure(error, action)
}

export function when(value: string | null): string {
  if (!value) return 'never'
  return new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
}

export function preview(value: unknown): string {
  if (typeof value === 'string') return value
  return JSON.stringify(value) ?? '—'
}
