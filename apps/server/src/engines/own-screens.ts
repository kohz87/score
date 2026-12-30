import { ENGINE_CAPABILITIES, type Engine } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import type { ScreenPort } from '../desks/screen-port.ts'
import { SHARED_DESK, type DeskWhy, type ScreenKind } from '../desks/types.ts'
import { getScoreAgent } from '../domain/score-agents/store.ts'
import { codingScreen } from '../runtimes/coding/store.ts'
import { isCodingRuntime } from './engine-of.ts'
import type { HermesPort } from '../hermes/index.ts'

// Whose screen it is (RT.R6-7): an agent of Score's has a desk, one of Hermes' its desktop. The page asks the same way for both.

const NOT_ITS_OWN = 'An agent with this name has no screen: the shared browser is called so.'

/** Whose runs have steps to watch. The coding programs' own have none. */
export const WATCHED: readonly Engine[] = ['hermes', 'score']

/** On one of Score's own desks: its agents, and the coding ones for the app they work on (decision 249). */
const onDesk = (engine: Engine | null): boolean => engine === 'score' || isCodingRuntime(engine)

/** Score's own desk can show what the agent is signed in to, so only a paired browser sees it (R6-8h). */
export const onlyPaired = onDesk

/** The one that a person turned on for an agent of Score's or a coding one; null: none. */
export function ownScreen(sqlite: DatabaseSync, agentId: string): ScreenKind | null {
  const own = getScoreAgent(sqlite, agentId)
  if (!own) return codingScreen(sqlite, agentId)
  return own.desktop ? 'desktop' : own.screen ? 'browser' : null
}

/** Why an agent has no screen to look at, or null. `why`: a person can turn it on. */
export function whyNoScreen(
  sqlite: DatabaseSync,
  agentId: string,
  engine: Engine | null,
): { reason: string; why?: DeskWhy } | null {
  // Beside the table of the engines, for only its own switch gives it one.
  if (isCodingRuntime(engine) && codingScreen(sqlite, agentId)) return null
  if (engine === null || !ENGINE_CAPABILITIES[engine].screen)
    return { reason: 'This agent has no desktop to show.' }
  return engine !== 'score' || ownScreen(sqlite, agentId)
    ? null
    : { reason: 'Turn on “Browser” or “Desktop” on this agent’s page first.', why: 'switched_off' }
}

/** `others`: the guarded Hermes port, which refuses the agents of every other engine. */
export function screensByEngine(
  desks: ScreenPort,
  others: HermesPort,
  engineOf: (agentId: string) => Engine | null,
): ScreenPort {
  /** Nobody gets the shared browser, with the person's sign-ins, by the way of an agent (R6-3f). */
  const mixedUp = (id: string) => id === SHARED_DESK && onDesk(engineOf(id))
  const of = (id: string): Partial<ScreenPort> =>
    onDesk(engineOf(id)) && !mixedUp(id) ? desks : others
  const none = { state: 'unavailable', reason: NOT_ITS_OWN } as const
  const refused = { ok: false, code: 'unavailable', message: 'Taking over isn’t available here.' } as const // prettier-ignore
  return {
    botScreenStatus: async (id, viewer) =>
      mixedUp(id) ? none : of(id).botScreenStatus!(id, viewer),
    botScreenFrame: async (id, viewer, size) =>
      mixedUp(id) ? none : of(id).botScreenFrame!(id, viewer, size),
    // An engine that can't tell has nobody who took over.
    botScreenHeld: async (id) => !mixedUp(id) && ((await of(id).botScreenHeld?.(id)) ?? false),
    botScreenTake: async (id, owner) => (await of(id).botScreenTake?.(id, owner)) ?? refused,
    botScreenInput: async (id, owner, takeoverId, events) =>
      (await of(id).botScreenInput?.(id, owner, takeoverId, events)) ?? 'lost',
    botScreenHeartbeat: (id, owner, takeoverId) =>
      of(id).botScreenHeartbeat?.(id, owner, takeoverId) ?? false,
    botScreenHandBack: async (id, owner, takeoverId) =>
      (await of(id).botScreenHandBack?.(id, owner, takeoverId)) ?? false,
  }
}
