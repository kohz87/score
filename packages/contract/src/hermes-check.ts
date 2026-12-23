import type { SystemStatus } from './types.ts'

/**
 * Whether Score says "Hermes was updated": approvals of Hermes agents are paused because its build isn't one Score has
 * checked. Never where no Hermes was ever seen: nothing of the person's is paused then.
 */
export function needsHermesCheck(status: SystemStatus | undefined): boolean {
  return Boolean(
    status &&
    !status.hermes.neverSeen &&
    !status.compatibility.tested &&
    status.compatibility.disabled.includes('gateway-approvals'),
  )
}
