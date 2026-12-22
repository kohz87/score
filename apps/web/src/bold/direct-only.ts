import { ENGINE_CAPABILITIES, type AgentSummary } from '@score/contract'
import { agentCan, agentEngine } from './agent-page/engine-sections.ts'

// RT.R2-13: an agent whose engine has only direct chats is listed in every picker of rooms, teams, jobs and workflows, but
// can't be chosen there. What it can do is read from ENGINE_CAPABILITIES; no picker names an engine. Since RT.R3 Score's own
// engine has rooms, leading and steps, but no tasks yet.

export const DIRECT_ONLY = 'Direct chats only for now'
export const NO_TASKS = 'Can’t take tasks yet'

type EngineOf = Pick<AgentSummary, 'engine' | 'runtime'>

/** Neither a room nor a step of a job takes it. An engine Score no longer offers is turned off, which is said elsewhere. */
export const isDirectOnly = (agent: EngineOf) =>
  agentEngine(agent) !== null && !agentCan(agent, 'rooms') && !agentCan(agent, 'worker')

/** For a list of names (`<option>`, a chip): the reason stands beside the name. */
export const directOnlyNote = (agent: EngineOf) => (isDirectOnly(agent) ? ` · ${DIRECT_ONLY}` : '')

/** Only Hermes' board has tasks for now: the reason beside an agent that can't be given one, or null. */
export const taskRefusal = (agent: EngineOf): string | null =>
  agentCan(agent, 'tasks') ? null : isDirectOnly(agent) ? DIRECT_ONLY : NO_TASKS

/** Plans a “lead decides” job. Leading a room is asked with `rooms`: a coding agent leads its messages too. */
export const canPlanJobs = (agent: EngineOf) => agentCan(agent, 'lead')

/** Compact is not drawn for an agent of Score's own engine until it has it; the coding programs' meter stays as it was. */
export const offersCompact = (agent: EngineOf) =>
  agentCan(agent, 'compact') || !agentCan(agent, 'ownProviders')

/** Its engine has no way to take a chat back at all, so no Rewind is drawn for it. */
export function neverRewinds(agent: EngineOf): boolean {
  const engine = agentEngine(agent)
  return engine !== null && ENGINE_CAPABILITIES[engine].rewind === 'no'
}
