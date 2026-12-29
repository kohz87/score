import type { RunningItem } from '@score/contract'
import { Chevron } from '../goal/goal-parts.tsx'
import { showSteps } from '../work-status/work-place.ts'
import { countOf } from './running-model.ts'

/** "2 commands running" in a strip, "2 running" on a phone; a press opens the whole list over the page. */
export function RunningCount({ items }: { items: readonly RunningItem[] }) {
  const words = countOf(items)
  if (!words) return null
  const [count, what, state] = words
  return (
    <button
      type="button"
      className="goal-count"
      aria-haspopup="dialog"
      onClick={() => showSteps(true)}
    >
      <span className="run-count">
        {count} {what && <span className="run-wide">{what}</span>} {state}
      </span>
      <Chevron />
    </button>
  )
}
