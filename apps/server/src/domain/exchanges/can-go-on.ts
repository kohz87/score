import type { DatabaseSync } from 'node:sqlite'
import { isRemovedAgent } from '../../engines/engine-of.ts'
import { agentAdmits } from '../agent-lifecycle.ts'
import { joinsRooms } from '../room-agents.ts'
import { roomMembers } from './actions.ts'
import { HeldTurnSchema } from './budget.ts'
import { pauseOptions } from './exchange-view.ts'
import type { ExchangeRow } from './row-schemas.ts'

/** Whether an answer of the person can still move this paused exchange on; else they can only end it (decision 260). */
export function canGoOn(sqlite: DatabaseSync, row: ExchangeRow): boolean {
  const takes = (agentId: string) =>
    joinsRooms(sqlite, agentId) && agentAdmits(sqlite, agentId) && !isRemovedAgent(sqlite, agentId)
  const held = row.held ? HeldTurnSchema.safeParse(JSON.parse(row.held)).data : undefined
  const leadTakes = () => {
    const lead = sqlite.prepare('SELECT lead_agent_id AS id FROM rooms WHERE id = ?').get(row.room_id)?.['id'] // prettier-ignore
    return typeof lead === 'string' && takes(lead)
  }
  return pauseOptions(sqlite, row).some((option) => {
    switch (option) {
      case 'stop':
      case 'close':
        return false
      case 'send_back':
        return takes(row.from_agent_id)
      case 'ask_again':
        return takes(row.pause_reason === 'no_decision' ? row.to_agent_id : row.from_agent_id)
      case 'lead_decides':
        return leadTakes()
      case 'answer_to_lead':
        return held !== undefined && leadTakes()
      case 'reassign':
        return roomMembers(sqlite, row.room_id).some((id) => id !== held?.agentId && takes(id))
      default:
        return held !== undefined && takes(held.agentId)
    }
  })
}
