import type { AgentSummary } from '@score/contract'

/** `/compress` was sent, with these words; each one is another object, so the meter sees that it was asked again. */
export type CompactAsk = { words: string }

export interface MeterProps {
  roomId: string
  agentId: string
  name: string
  /** The session to read; the room session when omitted (a job's thread passes its own). */
  sessionId?: string
  /** Changes after every finished reply: the reading is refreshed. */
  finishedReplies: number
  /** False for an agent whose engine can't compact: no Compact, and no words of Hermes's. */
  canCompact?: boolean
  /** Opens the popover on the compact confirmation (the `/compress` command). */
  confirmSignal?: CompactAsk | null | undefined
  /** A coding program's: its size and its Compact are the program's own, drawn by `ChatSize`. */
  program?: (Pick<AgentSummary, 'status'> & { runtime: 'claude-code' | 'codex' }) | undefined
  /** `bar`: the chat's context bar draws it as "Context ▬ N%" (mock-up board 18) instead of the ring. */
  variant?: 'ring' | 'bar'
}
