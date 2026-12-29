import type { AgentSummary } from '@score/contract'
import { useContext } from 'react'
import { roomWords } from './work-model.ts'
import { ResultsPlaceContext } from './work-place.ts'
import { useChatWork } from './work-queries.ts'
import { StripSum } from './StripSum.tsx'
import { nameIn, WorkMark } from './WorkRows.tsx'
import '../goal/goal.css'

/** Above the message box of a room, only where there is no Results beside the chat: who is at work or waits, and the steps. */
export function RoomStrip({
  roomId,
  jobId,
  agents,
}: {
  roomId: string
  jobId: string | null
  agents: readonly AgentSummary[]
}) {
  const isAway = useContext(ResultsPlaceContext) === 'away'
  const work = useChatWork(isAway ? roomId : null, jobId)
  const said = work?.show ? roomWords(work, nameIn(agents)) : null
  if (!said) return null
  return (
    <section className="goal-strip" data-protected="flex" aria-label="Work in progress">
      <div className="goal-strip-top">
        <WorkMark mark={said.asks ? 'asks' : 'now'} />
        <StripSum words={said.words} work={work} />
      </div>
    </section>
  )
}
