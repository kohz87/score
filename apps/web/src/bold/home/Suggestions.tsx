import type { Suggestion } from '@score/contract'
import { useEffect, useRef } from 'react'
import { useFirst } from './MoreRows.tsx'
import { SuggestionRow, type Settled } from './SuggestionRow.tsx'
import { WhereRead } from './WhereRead.tsx'

/** The suggestions. One that was pressed leaves a line where it stood, until the page is opened again. */
export function Suggestions({
  suggestions,
  settled,
  nameOf,
  onSettled,
}: {
  suggestions: Suggestion[]
  settled: Settled[]
  nameOf: (agentId: string) => string
  onSettled: (settled: Settled) => void
}) {
  const list = useRef<HTMLUListElement>(null)
  /** Its button is gone: whoever uses the keyboard goes on where they pressed. */
  const pressed = useRef<string | null>(null)
  useEffect(() => {
    if (pressed.current === null) return
    list.current
      ?.querySelector<HTMLElement>(`[data-settled="${CSS.escape(pressed.current)}"]`)
      ?.focus({ preventScroll: true })
    pressed.current = null
  }, [settled])
  const rows: (Suggestion | Settled)[] = suggestions.filter(
    ({ id }) => !settled.some((one) => one.id === id),
  )
  for (const one of [...settled].sort((a, b) => a.index - b.index)) rows.splice(one.index, 0, one)
  const { shown, more } = useFirst(rows, { of: 'Suggestions' })
  return (
    <>
      <ul ref={list} className="bold-brief-list">
        {shown.map((row, index) =>
          'index' in row ? (
            <li
              key={row.id}
              className="bold-brief-row bold-brief-over"
              data-settled={row.id}
              tabIndex={-1}
            >
              <div className="bold-brief-text">
                <span>{row.title}</span>
                <span className="bold-brief-why">{row.text}</span>
              </div>
              {row.link && (
                <WhereRead link={row.link} className="bold-home-open">
                  Open<span className="bold-sr-only"> {row.title}</span>
                </WhereRead>
              )}
            </li>
          ) : (
            <SuggestionRow
              key={row.id}
              suggestion={row}
              nameOf={nameOf}
              onSettled={(one) => {
                pressed.current = one.id
                onSettled({ ...one, index })
              }}
            />
          ),
        )}
      </ul>
      {more}
    </>
  )
}
