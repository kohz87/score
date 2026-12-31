import { folderOfMessage, type GoalWork } from '@score/contract'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { holdPlace } from '../../routes/chat/hold-place.ts'
import { Markdown } from '../../routes/chat/Markdown.tsx'
import { boldRoomLink } from '../bold-links.ts'

/** The height of a line, as in goal-work.css. */
const ROW = 21
const FOLDED = 12
/** Nobody presses a button for a line or two. */
const SPARE = 2

/** What the person asked for (decision 256): the last answer of the agent who starts, whole, and the way to all that was written. */
export function GoalAnswer({
  goalId,
  answer,
  title,
  chat,
}: {
  goalId: string
  answer: NonNullable<GoalWork['answer']> | null
  /** Said above it when it isn't simply the answer. */
  title: string | null
  chat: GoalWork['chat']
}) {
  if (!answer && !chat) return null
  return (
    <div className="goal-answer">
      {answer && title && <h3>{title}</h3>}
      {answer && <Answer answer={answer} />}
      {chat && (
        <Link className="link goal-whole-work" to={boldRoomLink(chat.roomId, `goal:${goalId}`)}>
          Read the whole work
        </Link>
      )}
    </div>
  )
}

function Answer({ answer }: { answer: NonNullable<GoalWork['answer']> }) {
  const { text, agentId, messageId } = answer
  const id = useId()
  const box = useRef<HTMLDivElement>(null)
  const words = useRef<HTMLDivElement>(null)
  const [long, setLong] = useState(false)
  const [whole, setWhole] = useState(false)
  // Only the drawn text knows how many lines it has here. Before the first picture of it, so nothing moves.
  useLayoutEffect(() => {
    const inside = words.current!
    const measure = () => setLong(inside.offsetHeight > (FOLDED + SPARE) * ROW)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const watcher = new ResizeObserver(measure)
    watcher.observe(inside)
    return () => watcher.disconnect()
  }, [text])
  return (
    <>
      <div id={id} ref={box} className={long && !whole ? 'goal-answer-folded' : undefined}>
        <div ref={words}>
          <Markdown
            text={text}
            pictures={
              agentId && messageId ? { agentId, folder: folderOfMessage(messageId) } : undefined
            }
          />
        </div>
      </div>
      {long && (
        <button
          type="button"
          className="btn sm ghost"
          aria-expanded={whole}
          aria-controls={id}
          // It opens downwards, and closes under the finger.
          onClick={({ currentTarget }) =>
            holdPlace(whole ? currentTarget : box.current!, () => setWhole(!whole))
          }
        >
          {whole ? 'Show less' : 'Show all'}
        </button>
      )}
    </>
  )
}
