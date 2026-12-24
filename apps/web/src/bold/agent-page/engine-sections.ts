import {
  ENGINE_CAPABILITIES,
  EngineSchema,
  type AgentSummary,
  type Engine,
  type EngineCapabilities,
} from '@score/contract'
import { runtimeLabel } from '../../components/runtime-label.ts'
import type { AgentSectionId } from './agent-sections.ts'

// What the agent page shows for what an engine lacks (RT-runtime.md 2.5): a whole section stays in place with one plain
// line, a single control is not drawn. Everything is read from ENGINE_CAPABILITIES; only an engine's words are here.

type EngineOf = Pick<AgentSummary, 'engine' | 'runtime'>

/** Who runs its turns; null = an engine Score no longer offers. A row from before RT.R1b names only its runtime. */
export function agentEngine(agent: EngineOf): Engine | null {
  if (agent.engine !== undefined) return agent.engine
  return EngineSchema.safeParse(agent.runtime ?? EngineSchema.enum.hermes).data ?? null
}

export function agentCan(agent: EngineOf, capability: keyof EngineCapabilities): boolean {
  const engine = agentEngine(agent)
  return engine !== null && Boolean(ENGINE_CAPABILITIES[engine][capability])
}

/**
 * A coding program runs it, so its turns are launches of that program: one with a plan of its own, or one Score no longer
 * offers. An agent on Score's own engine is none.
 */
export const isCodingProgram = (agent: EngineOf): boolean =>
  agentEngine(agent) === null || agentCan(agent, 'quota')

/** Hermes keeps what its agents remember; of all others it is a folder in Knowledge. */
export const keepsOwnMemory = (agent: EngineOf): boolean =>
  !isCodingProgram(agent) && !agentCan(agent, 'ownProviders')

/** The one line a section shows when the engine has none of it; null = it has something to show. */
export function sectionGap(agent: EngineOf, section: AgentSectionId): string | null {
  const engine = agentEngine(agent)
  if (engine === null) return null
  const can = ENGINE_CAPABILITIES[engine]
  const who = `${runtimeLabel(engine) ?? 'Hermes'} agents`
  switch (section) {
    case 'agent-personality':
    case 'agent-model':
    case 'agent-work':
      return null
    case 'agent-safety':
      // A program with a plan of its own has an access level instead of approvals; an agent whose models are Score's own
      // has a profile that says where its commands run.
      return can.approvals || can.quota || can.ownProviders
        ? null
        : `${who} don’t run commands or change files, so there is nothing to ask you about.`
    case 'agent-section-tools':
      return can.approvals || can.quota || can.ownProviders ? null : `${who} don’t have tools yet.`
    case 'agent-memory-skills':
      // What every agent remembers is on the page; the line is about skills.
      return can.skills ? null : `${who} don’t have skills in Score.`
  }
  const never: never = section
  return never
}
