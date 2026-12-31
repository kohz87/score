import type { AgentSummary } from '@score/contract'
import { StopIcon } from '../../components/StopIcon.tsx'
import { offersCompact } from '../../bold/direct-only.ts'
import type { CompactAsk } from './context-meter-types.ts'
import { ContextMeter } from './ContextMeter.tsx'
import { SendArrow } from './SendArrow.tsx'

export function ComposerSendControls({
  roomMode,
  roomId,
  agents,
  meterAgents,
  finishedReplies,
  compactSubject,
  compactSignal,
  writingCount,
  hasMessage,
  stopping,
  hold,
  pending,
  uploading,
  stopReplies,
}: {
  roomMode: boolean
  roomId: string
  agents: AgentSummary[]
  meterAgents: string[]
  finishedReplies: number
  compactSubject: string | null
  compactSignal: CompactAsk | null
  writingCount: number
  /** Words, or a picture: something to send. */
  hasMessage: boolean
  stopping: boolean
  hold?: string
  pending: boolean
  uploading: number
  stopReplies: () => Promise<void>
}) {
  return (
    <span className="chat-send-group">
      {/* Context rings sit just left of Send (owner request): one per addressed agent. */}
      {!roomMode && meterAgents.length > 0 && (
        <div className="chat-meter" role="group" aria-label="Context use">
          {meterAgents.map((id) => (
            <ContextMeter
              key={id}
              roomId={roomId}
              agentId={id}
              name={agents.find((agent) => agent.id === id)?.name ?? id}
              canCompact={offersCompact(agents.find((agent) => agent.id === id) ?? {})}
              finishedReplies={finishedReplies}
              confirmSignal={id === compactSubject ? compactSignal : undefined}
            />
          ))}
        </div>
      )}
      {writingCount > 0 && !hasMessage ? (
        <button
          type="button"
          className="chat-send chat-send--stop"
          data-protected="inline-flex"
          aria-label={stopping ? 'Stopping…' : 'Stop'}
          title="Stop"
          aria-busy={stopping}
          disabled={stopping}
          onClick={() => void stopReplies()}
        >
          <StopIcon />
        </button>
      ) : (
        <button
          type="submit"
          className="chat-send"
          disabled={!hasMessage || Boolean(hold) || pending || uploading > 0}
        >
          {roomMode ? <SendArrow /> : 'Send'}
        </button>
      )}
    </span>
  )
}
