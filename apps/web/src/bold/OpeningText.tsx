import type { TaskSummary } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { useId, useState, type ReactNode } from 'react'
import { unseen } from './code/code-words.ts'
import { readTask, taskDetailKey } from './room/task-queries.ts'
import './opening-text.css'

// All that an agent is told when the person presses Start (RT.U5-6, decision 230): the same words, piece by piece, wherever Start is
// offered. What may hold words from outside is marked, and a long text is folded until the person opens it.

/** `task.updatedAt` is in the key: a changed task is read again, and only the version that was read can be started. */
export const useOpening = (task: TaskSummary, enabled = true) =>
  useQuery({
    queryKey: [...taskDetailKey(task.id), task.updatedAt],
    queryFn: ({ signal }) => readTask(task.id, signal),
    enabled,
    retry: false,
  })

const LONG_CHARS = 700
const LONG_LINES = 12
const isLong = (words: string) => words.length > LONG_CHARS || words.split('\n').length > LONG_LINES

export function OpeningText({
  detail,
  label,
  failed,
  id,
}: {
  detail: ReturnType<typeof useOpening>
  /** Whose text it is. */
  label: string
  /** What to do when it can't be read. */
  failed: string
  id?: string
}) {
  const own = useId()
  const [whole, setWhole] = useState(false)
  const box = id ?? own
  const frame = (inside: ReactNode, folded = false) => (
    <div
      className={folded ? 'bold-opening is-folded' : 'bold-opening'}
      data-protected="block"
      id={box}
      role="region"
      aria-label={label}
      tabIndex={0}
    >
      {inside}
    </div>
  )
  if (!detail.data) return frame(detail.isError ? failed : 'Loading the text…')
  const { body, opening } = detail.data
  const pieces = opening ?? [
    { text: body.trim() || 'Only the title. There is no more text.', outside: false },
  ]
  // Pieces that follow each other and are marked alike stand together.
  const parts = pieces.reduce<{ outside: boolean; texts: string[] }[]>((all, piece) => {
    const last = all.at(-1)
    if (last?.outside === piece.outside) last.texts.push(piece.text)
    else all.push({ outside: piece.outside, texts: [piece.text] })
    return all
  }, [])
  const long = isLong(pieces.map(({ text }) => text).join('\n\n'))
  const outside = pieces.some((piece) => piece.outside)
  return (
    <>
      {frame(
        parts.map(({ texts, outside: marked }, index) =>
          marked ? (
            <div key={index} className="bold-opening-outside" data-protected="block">
              <span className="bold-opening-mark" data-protected="block">
                May hold words from outside
              </span>
              <div>{unseen(texts.join('\n\n'))}</div>
            </div>
          ) : (
            <div key={index}>{unseen(texts.join('\n\n'))}</div>
          ),
        ),
        long && !whole,
      )}
      {long && (
        <button
          type="button"
          className="btn sm ghost bold-opening-more"
          aria-expanded={whole}
          aria-controls={box}
          onClick={() => setWhole((open) => !open)}
        >
          {whole ? 'Fold the text' : outside ? 'Show all, with words from outside' : 'Show all'}
        </button>
      )}
    </>
  )
}
