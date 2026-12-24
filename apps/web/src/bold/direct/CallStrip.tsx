import type { AgentSummary, Job } from '@score/contract'
import { JobBar, NextUp } from '../room/JobBar.tsx'
import { openCall } from './direct-model.ts'

/**
 * What outside apps ask of this agent (RT.U3-16), kept apart from the person's talk: the call it works on, which the person
 * can stop, and the ones that wait for it.
 */
export function CallStrip({
  roomId,
  chats,
  agents,
  shown,
  onShow,
}: {
  roomId: string
  chats: Job[]
  agents: AgentSummary[]
  /** The chat that is open. */
  shown: string | null
  onShow: (jobId: string) => void
}) {
  const call = openCall(chats)
  return (
    <div className="bold-job-strip">
      {call && (
        <JobBar
          job={call}
          agents={agents}
          menu={
            shown !== call.id && (
              <button type="button" className="btn sm" onClick={() => onShow(call.id)}>
                Show
              </button>
            )
          }
        />
      )}
      <NextUp roomId={roomId} fold />
    </div>
  )
}
