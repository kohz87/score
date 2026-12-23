import { Link } from 'react-router'
import type { ScreenWords } from './screen-state.ts'

/** One line under a screen: what is the matter and the one thing to do about it. */
export function ScreenNote({
  words,
  problem = null,
  after = '',
  onShow,
  onAgain,
}: {
  words: ScreenWords
  /** Why what was pressed didn't work. */
  problem?: string | null
  after?: string
  onShow: () => void
  onAgain: () => void
}) {
  const { text, link, act } = words
  return (
    <div className="bold-screen-note">
      <p role="status">
        {text}
        {after}
      </p>
      {link && (
        <Link className="btn sm" to={link.to}>
          {link.label}
        </Link>
      )}
      {act && (
        <button type="button" className="btn sm" onClick={act === 'show' ? onShow : onAgain}>
          {act === 'show' ? 'Show the live picture' : 'Try again'}
        </button>
      )}
      {problem && <p role="alert">{problem}</p>}
    </div>
  )
}
