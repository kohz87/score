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
  /** May do work that an outside app starts (a trigger, RT.U3-16). A program on the person's own plan may not. */
  outside: boolean
  /** Watching and taking over the agent's desktop. */
  screen: boolean
  /** Its program reports plan quota. */
  quota: boolean
  /** Its runs can carry an API cost. */
  apiCost: boolean
  /** Its models come from Score's own providers (`/api/model-providers`). */
  ownProviders: boolean
  /** Has no tool for a to-do list, so it writes its steps into its answers (decision 260). */
  stepsInAnswer: boolean
  /** `fresh`: a rewind drops the agent's session, so it starts again without memory of the chat. */
  rewind: 'yes' | 'fresh' | 'no'
}

/** A coding program: a separate worker that can't lead. */
const CODING_WORKER: Readonly<EngineCapabilities> = {
  rooms: true,
  lead: false,
  worker: true,
  approvals: false,
  compact: false,
  memory: false,
  skills: false,
  subagents: false,
  tasks: true,
  schedules: false,
  outside: false,
  screen: false,
  quota: true,
  apiCost: false,
  ownProviders: false,
  stepsInAnswer: false,
  rewind: 'fresh',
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
    outside: true,
    screen: true,
    quota: false,
    apiCost: true,
    ownProviders: false,
    stepsInAnswer: false,
    rewind: 'yes',
  },
  score: {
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
    outside: true,
    screen: true,
    quota: false,
    apiCost: true,
    ownProviders: true,
    stepsInAnswer: false,
    rewind: 'yes',
  },
  codex: { ...CODING_WORKER, outside: true, stepsInAnswer: true },
  'claude-code': { ...CODING_WORKER, compact: true },
}
