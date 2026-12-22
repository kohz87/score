import { ENGINE_CAPABILITIES } from '@score/contract'
import { afterAll, beforeAll } from 'vitest'

type Can = Pick<(typeof ENGINE_CAPABILITIES)['score'], 'rooms' | 'lead' | 'worker' | 'approvals'>

/** Sets what Score's own engine can do, in memory, and gives the way back. The contract's own values may be either. */
export function scoreCan(on: boolean | Partial<Record<keyof Can, boolean>>): () => void {
  const score = ENGINE_CAPABILITIES.score as Record<keyof Can, boolean>
  const { rooms, lead, worker, approvals } = score
  Object.assign(
    score,
    typeof on === 'boolean' ? { rooms: on, lead: on, worker: on, approvals: on } : on,
  )
  return () => void Object.assign(score, { rooms, lead, worker, approvals })
}

/** For a whole file about an engine that can't do these things: what its tests say holds whatever Score's own can by now. */
export function scoreCanNothing(): void {
  let back: () => void
  beforeAll(() => void (back = scoreCan(false)))
  afterAll(() => back())
}
