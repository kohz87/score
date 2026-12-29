import { homeMark, homeTotal, homeWords, pressingWords } from './home-model.ts'
import { useHomeCard } from './HomeCard.tsx'
import { WorkMark } from './WorkRows.tsx'
import './work-status.css'
import './home-status.css'

/** In the head of Home, where nothing follows it: work that began while Home was open. A press brings the card. */
export function HomeWorkButton() {
  const { work, isIn, bring } = useHomeCard()
  if (!work || isIn || homeTotal(work) === 0) return null
  const all = homeWords(work.counts)
  const { count, words } = pressingWords(work.counts)
  return (
    <button
      type="button"
      className="btn ghost wst-home-new"
      aria-label={`${all}: show the work status`}
      title={all}
      onClick={bring}
    >
      <WorkMark mark={homeMark(work.counts)} />
      <span>
        {count}
        <span className="wst-home-new-words"> {words}</span>
      </span>
    </button>
  )
}
