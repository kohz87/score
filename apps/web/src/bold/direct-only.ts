import { ENGINE_CAPABILITIES, type AgentSummary } from '@score/contract'
import { agentCan, agentEngine } from './agent-page/engine-sections.ts'

// RT.R2-13: an agent whose engine has only direct chats is listed in every picker of rooms, teams, jobs and workflows, but
// can't be chosen there. What it can do is read from ENGINE_CAPABILITIES; no picker names an engine. Since RT.R3 Score's own
// engine has rooms, leading and steps, and since RT.R5 tasks; the coding programs have tasks since RT.U5-6.

export const DIRECT_ONLY = 'Direct chats only for now'
/** What ran it is no part of Score any more. */
export const NO_ENGINE = 'Turned off'

type EngineOf = Pick<AgentSummary, 'engine' | 'runtime'>

/** Neither a room nor a step of a job takes it. An engine Score no longer offers is turned off, which is said elsewhere. */
export const isDirectOnly = (agent: EngineOf) =>
  agentEngine(agent) !== null && !agentCan(agent, 'rooms') && !agentCan(agent, 'worker')

/** For a list of names (`<option>`, a chip): the reason stands beside the name. */
export const directOnlyNote = (agent: EngineOf) => (isDirectOnly(agent) ? ` · ${DIRECT_ONLY}` : '')

type Worker = EngineOf & Partial<Pick<AgentSummary, 'lifecycle' | 'status'>>

/** The reason beside an agent that can't be given a task now, or null. */
export function taskRefusal(agent: Worker): string | null {
  if (!agentCan(agent, 'tasks')) return isDirectOnly(agent) ? DIRECT_ONLY : NO_ENGINE
  switch (agent.lifecycle?.state) {
    case 'setting_up':
      return 'Not ready yet'
    case 'needs_attention':
      return 'Has to be set up: see its page'
    case 'deleting':
    case 'removed':
      return 'Removed'
    default:
      return null
  }
}

/** For a list of names: why it can't be chosen, or that a task for it waits. */
export function taskNote(agent: Worker): string {
  const note = taskRefusal(agent) ?? (agent.status === 'paused' ? 'Paused: starts later' : null)
  return note ? ` · ${note}` : ''
}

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
