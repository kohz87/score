import type { CodingBox } from '@score/contract'
import type { driverFor } from '../drivers.ts'
import type { StoredCodingAgent } from '../store.ts'
import type { AgentBoxes } from './agent-box.ts'

// Whether commands of an agent can run in a box, and what its page says of that (decision 266).

type Driver = ReturnType<typeof driverFor>

/** As the end of a sentence; null: a box can start. */
export function noBox(
  boxes: AgentBoxes | undefined,
  driver: Driver,
  version: string | null,
  folder: string,
): string | null {
  if (!boxes) return 'this Score has none'
  // A newer one may start commands in another way. What Score allows then finds no box around it and ends itself (`guarded`).
  if (version === null || !driver.box || isOlder(version, driver.box.since))
    return `it needs ${driver.label} ${driver.box?.since ?? ''} or newer`
  return boxes.unready(folder)
}
const isOlder = (one: string, other: string): boolean =>
  one.localeCompare(other, 'en', { numeric: true }) < 0

/** Null: this agent has none, whatever is chosen. */
export function boxView(
  boxes: AgentBoxes | undefined,
  agent: StoredCodingAgent,
  driver: Driver,
  version: string | null,
): CodingBox | null {
  if (!driver.box || agent.permission !== 'workspace-write') return null
  const why = noBox(boxes, driver, version, agent.workspace)
  return {
    on: agent.boxCommands,
    problem: why && `The box can’t start: ${why}. Commands ask as before.`,
  }
}
