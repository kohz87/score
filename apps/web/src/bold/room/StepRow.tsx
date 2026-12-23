import type { ReactNode } from 'react'
import './bold-request-queue.css'

/** "‹ 1 of 7 ›" under a card that others wait behind. The steps go round, so no button dies under the keyboard. */
export function StepRow({
  place,
  total,
  what,
  onStep,
  children,
}: {
  place: number
  total: number
  /** What is stepped through, for the buttons' names: "request", "question". */
  what: string
  /** The place to go to, from 1. */
  onStep: (place: number) => void
  children?: ReactNode
}) {
  return (
    <div className="bold-queue-row" data-protected="flex">
      <span className="bold-queue-steps">
        <button
          type="button"
          className="btn sm ghost"
          aria-label={`Previous ${what}`}
          onClick={() => onStep(place === 1 ? total : place - 1)}
        >
          ‹
        </button>
        <span className="bold-queue-place">
          {place} of {total}
        </span>
        <button
          type="button"
          className="btn sm ghost"
          aria-label={`Next ${what}`}
          onClick={() => onStep(place === total ? 1 : place + 1)}
        >
          ›
        </button>
      </span>
      {children}
    </div>
  )
}
