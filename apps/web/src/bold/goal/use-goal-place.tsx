import type { AgentSummary } from '@score/contract'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ApiError } from '../../data/api.ts'
import { actOnGoal, useOpenGoal } from './goal-queries.ts'
import { GoalForm } from './GoalForm.tsx'
import { GoalPaused } from './GoalPaused.tsx'
import { GoalStrip } from './GoalStrip.tsx'
import './goal.css'
import './goal-form.css'

/**
 * The goal of the chat that is shown: the strip above the message box while it works, and at the end of the chat, where
 * the person reads, the card to change it or the reason why it stands still.
 */
export function useGoalPlace({
  roomId,
  jobId,
  on,
  agents,
}: {
  roomId: string
  jobId: string | null
  /** The agent of this chat can work on a goal. */
  on: boolean
  agents: readonly AgentSummary[]
}): { atEnd: ReactNode; strip: ReactNode } {
  const goal = useOpenGoal(roomId, jobId, on)
  const [changing, setChanging] = useState<string | null>(null)
  const end = useRef<HTMLDivElement>(null)
  // What the person's press opens is read next, so the keyboard goes there; nothing else takes it.
  const [wanted, setWanted] = useState(false)
  const back = useRef<Element | null>(null)
  const started = goal && goal.state !== 'filling' && goal.state !== 'ended' ? goal : null
  const change = started !== null && changing === started.id
  const paused = started?.state === 'paused'
  useEffect(() => {
    const title = wanted && end.current?.querySelector<HTMLElement>('[data-goal-title]')
    if (!title) return
    setWanted(false)
    title.focus({ preventScroll: true })
    title.closest('section')?.scrollIntoView({ block: 'nearest' })
  }, [change, paused, wanted])
  if (!started) return { atEnd: null, strip: null }
  const toggle = () => {
    if (!change) back.current = document.activeElement
    setChanging(change ? null : started.id)
    setWanted(!change)
  }
  const close = () => {
    setChanging(null)
    if (back.current instanceof HTMLElement && back.current.isConnected) back.current.focus()
    else setWanted(true)
  }
  return {
    atEnd: (change || paused) && (
      <div ref={end} className="goal-end-of-chat">
        {change ? (
          <GoalForm key={started.id} goal={started} agents={agents} mode="change" onClose={close} />
        ) : (
          <GoalPaused goal={started} agents={agents} onChange={toggle} />
        )}
      </div>
    ),
    strip: !paused && (
      <GoalStrip
        goal={started}
        agents={agents}
        changing={change}
        onChange={toggle}
        onStop={async () => {
          try {
            await actOnGoal(started.id, 'stop')
            setChanging(null)
            setWanted(true)
            return null
          } catch (error) {
            return error instanceof ApiError ? error.message : 'Couldn’t stop it. Try again.'
          }
        }}
      />
    ),
  }
}
