import type { Engine } from './run-kinds.ts'

// What each engine can do (RT-runtime.md 2.5). Capabilities depend on the engine alone, so this is a constant that is never
// sent; a phase that adds a capability changes its row here.

export interface EngineCapabilities {
  rooms: boolean
  lead: boolean
  worker: boolean
  approvals: boolean
  compact: boolean
  memory: boolean
  skills: boolean
  subagents: boolean
  tasks: boolean
  schedules: boolean
  /** Watching and taking over the agent's desktop. */
  screen: boolean
  /** Its program reports plan quota. */
  quota: boolean
  /** Its runs can carry an API cost. */
  apiCost: boolean
  /** Its models come from Score's own providers (`/api/model-providers`). */
  ownProviders: boolean
  /** `fresh`: a rewind drops the agent's session, so it starts again without memory of the chat. */
  rewind: 'yes' | 'fresh' | 'no'
}

export const ENGINE_CAPABILITIES: Readonly<Record<Engine, Readonly<EngineCapabilities>>> = {
  hermes: {
    rooms: true,
    lead: true,
    worker: true,
    approvals: true,
    compact: true,
    memory: true,
    skills: true,
    subagents: true,
    tasks: true,
    schedules: true,
    screen: true,
    quota: false,
    apiCost: true,
    ownProviders: false,
    rewind: 'yes',
  },
  // R3 adds rooms, lead, worker and approvals; R4 rewind, compact, memory, skills and subagents; R5 tasks and schedules;
  // R6 the screen.
  score: {
    rooms: false,
    lead: false,
    worker: false,
    approvals: false,
    compact: false,
    memory: false,
    skills: false,
    subagents: false,
    tasks: false,
    schedules: false,
    screen: false,
    quota: false,
    apiCost: true,
    ownProviders: true,
    rewind: 'no',
  },
  codex: {
    rooms: true,
    lead: false,
    worker: true,
    approvals: false,
    compact: false,
    memory: false,
    skills: false,
    subagents: false,
    tasks: false,
    schedules: false,
    screen: false,
    quota: true,
    apiCost: false,
    ownProviders: false,
    rewind: 'fresh',
  },
}
