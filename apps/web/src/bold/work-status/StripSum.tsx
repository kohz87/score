import type { ChatWork } from '@score/contract'
import { Chevron } from '../goal/goal-parts.tsx'
import { countWords, TICK_NOTE } from './work-model.ts'
import { showSteps } from './work-place.ts'
import '../room/bold-request-queue.css'
import './work-status.css'

/** The first words of a strip, with "3 of 7 done" where Results doesn't say it: then a press opens the whole list over the page. */
export function StripSum({ words, work }: { words: string; work: ChatWork | null }) {
  if (!work || work.total === 0)
    return (
      <div className="goal-sum">
        <b>{words}</b>
      </div>
    )
  return (
    <button
      type="button"
      className="goal-sum"
      title={TICK_NOTE}
      aria-haspopup="dialog"
      onClick={() => showSteps(true)}
    >
      <b>{words}</b>{' '}
      <span className="wst-count">
        {countWords(work)}
        <Chevron />
      </span>
    </button>
  )
}
