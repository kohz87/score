import type { GoalView } from '@score/contract'
import { useEffect, useId, useRef } from 'react'
import { roundWords } from './goal-words.ts'
import './goal-room.css'

/** One goal in a chat (decision 257): what the person sees when they write /goal once more. Their words stay in the message box. */
export function SecondGoal({
  goal,
  onShow,
  onClose,
}: {
  goal: GoalView
  onShow: () => void
  onClose: () => void
}) {
  const id = useId()
  const first = useRef<HTMLButtonElement>(null)
  useEffect(() => first.current?.focus({ preventScroll: true }), [])
  return (
    <div className="goal-over goal-second" role="region" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>A goal is already at work in this chat</h3>
      <p className="goal-words">{goal.orders.text}</p>
      <p className="goal-quiet">
        {roundWords(goal)}. Another chat in this room can have its own goal.
      </p>
      <div className="goal-acts">
        <button ref={first} type="button" className="btn primary" onClick={onShow}>
          Show this goal
        </button>
        <button type="button" className="btn ghost" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  )
}
