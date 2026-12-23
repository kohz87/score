import { useId } from 'react'
import { wordsOf, type Question } from './board-questions.ts'
import type { Point } from './board-geometry.ts'

/** Under the card it is about: both texts and the choice. It decides whose text stays, so no look may hide it. */
export function BoardQuestion({
  question,
  at,
  onChoose,
}: {
  question: Question
  at: Point
  onChoose: (id: string, keep: 'mine' | 'theirs') => void
}) {
  const words = wordsOf(question)
  const title = useId()
  return (
    <section
      className="board-question"
      data-protected="flex"
      role="group"
      aria-labelledby={title}
      style={{ left: at.x, top: at.y }}
    >
      <p id={title} role="alert" className="board-question-title">
        {words.title}
      </p>
      <dl>
        <div>
          <dt>Your text</dt>
          <dd dir="auto">{question.mine}</dd>
        </div>
        {question.kind === 'conflict' && (
          <div>
            <dt>The text now</dt>
            <dd dir="auto">{question.theirs}</dd>
          </div>
        )}
      </dl>
      <div className="board-question-acts">
        <button type="button" className="btn primary" onClick={() => onChoose(question.id, 'mine')}>
          {words.mine}
        </button>
        <button type="button" className="btn ghost" onClick={() => onChoose(question.id, 'theirs')}>
          {words.theirs}
        </button>
      </div>
    </section>
  )
}
