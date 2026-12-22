import { ENGINE_CAPABILITIES, type EngineCapabilities } from '@score/contract'
import { afterEach, beforeEach } from 'vitest'

/**
 * For the tests after it in this file (or `describe`): what Score's own engine can do, set in memory and set back after
 * each. The rule for an engine without rooms and steps has to hold whatever Score's own can by now.
 */
export function scoreCan(changed: Partial<EngineCapabilities>): void {
  const score = ENGINE_CAPABILITIES.score as EngineCapabilities
  let own: EngineCapabilities
  beforeEach(() => {
    own = { ...score }
    Object.assign(score, changed)
  })
  afterEach(() => void Object.assign(score, own))
}
export const DIRECT_CHATS_ONLY = {
  rooms: false,
  lead: false,
  worker: false,
  tasks: false,
  schedules: false,
} as const
