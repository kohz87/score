import type { AgentSummary, ChatWork, WorkRound } from '@score/contract'
import type { ReactNode } from 'react'
import { GoalNow } from '../goal/GoalNow.tsx'
import { useFocusKept } from '../running/running-focus.ts'
import { useRows, useServerNow } from '../running/running-queries.ts'
import { useChatWork } from './work-queries.ts'
import { countWords, isSeveral, noteOf, partsOf, TICK_NOTE, type Asked, type Parts, type Section, type SectionName } from './work-model.ts' // prettier-ignore
import { showSteps, useStepsOf, useStepsShown } from './work-place.ts'
import { WorkDialog } from './WorkDialog.tsx'
import { nameIn, runsIn, WorkSection, type Shown } from './WorkRows.tsx'

/** All steps, once for a chat; the card and the strips open it. */
export function StepsWindow({
  roomId,
  jobId,
  ...rest
}: {
  roomId: string | null
  jobId: string | null
  agents: readonly AgentSummary[]
  onAnswer: (asked: Asked) => void
}) {
  useStepsOf(`${roomId} ${jobId}`)
  const isShown = useStepsShown()
  return isShown && roomId ? <Steps roomId={roomId} jobId={jobId} {...rest} /> : null
}

const whole = (parts: Parts, names: readonly SectionName[]): Section[] =>
  names
    .filter((name) => parts[name].length > 0)
    .map((name) => ({ name, rows: parts[name], two: true, of: null }))
const OPEN = ['asks', 'now', 'open', 'next'] as const

function Column({
  title,
  sections,
  left,
  shown,
  children,
}: {
  title?: string
  sections: readonly Section[]
  /** Of a very long list the oldest steps are only counted. */
  left: number
  shown: Shown
  children?: ReactNode
}) {
  if (sections.length === 0 && left === 0 && !children) return null
  return (
    <div>
      {title && <h3>{title}</h3>}
      {sections.map((section) => (
        <WorkSection key={section.name} section={section} {...shown} />
      ))}
      {left > 0 && <p className="goal-quiet">{`${left} more, too many to show`}</p>}
      {children}
    </div>
  )
}
const leftOf = ({ agents }: Pick<ChatWork, 'agents'>) =>
  agents.reduce((sum, { stepsLeft }) => sum + stepsLeft, 0)

function Steps({
  roomId,
  jobId,
  agents,
  onAnswer,
}: {
  roomId: string
  jobId: string | null
  agents: readonly AgentSummary[]
  onAnswer: (asked: Asked) => void
}) {
  // What the card has stands there until the whole of it has come.
  const short = useChatWork(roomId, jobId)
  const full = useChatWork(roomId, jobId, true)
  const work = full ?? short
  const runs = useRows(work?.running ?? null)
  const now = useServerNow(work, true)
  const parts = work && partsOf(work, runs, roomId)
  const kept = useFocusKept(parts ? runsIn(whole(parts, OPEN)) : [])
  if (!work || !parts) return null
  const shown = { agents, now, onAnswer, several: isSeveral(work, runs) }
  const left = full ? leftOf(full) : 0
  const open = whole(parts, OPEN)
  const done = whole(parts, ['done'])
  const { goal, earlier } = work
  const roundOf = (round: WorkRound) => {
    const own = partsOf({ agents: round.agents, pauses: [] }, [], roomId)
    const several = isSeveral({ agents: round.agents, pauses: [] }, [])
    return (
      <Column
        key={round.round}
        title={`Round ${round.round}`}
        sections={whole(own, [...OPEN, 'done'])}
        left={leftOf(round)}
        shown={{ ...shown, several }}
      />
    )
  }
  const isTwo = goal ? earlier.length > 0 : open.length > 0 && done.length + left > 0
  return (
    <WorkDialog
      onClose={() => showSteps(false)}
      sub={
        <span title={TICK_NOTE}>
          {[countWords(work), noteOf(work, nameIn(agents))].filter(Boolean).join(' · ')}
        </span>
      }
    >
      <div className={`wst-columns${isTwo ? '' : ' is-one'}`} data-runs {...kept}>
        {goal ? (
          <>
            <Column
              title={`Round ${goal.round}`}
              sections={[...open, ...done]}
              left={left}
              shown={shown}
            >
              <GoalNow goalId={goal.goalId} agents={agents} />
            </Column>
            {earlier.length > 0 && <div>{earlier.map(roundOf)}</div>}
          </>
        ) : (
          <>
            <Column sections={open} left={0} shown={shown} />
            <Column sections={done} left={left} shown={shown} />
          </>
        )}
        {open.length + done.length === 0 && <p className="goal-quiet">Nothing is at work now.</p>}
      </div>
    </WorkDialog>
  )
}
