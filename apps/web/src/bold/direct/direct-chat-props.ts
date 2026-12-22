import type { AgentSummary } from '@score/contract'
import type { HeadSlots } from '../chats/room-head-slots.ts'

/** What every part of a one-to-one needs from the page that mounts it. */
export type DirectChatProps = {
  agent: AgentSummary
  agents: AgentSummary[]
  head: HeadSlots
  /** The context bar's way into the side panel. */
  onChatInfo: () => void
}
