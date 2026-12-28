import type { LongCommand } from '@score/contract'
import { useEffect, useRef, type ReactNode } from 'react'
import { UNKNOWN } from './long-work-model.ts'
import './long-work.css'

type Row = Pick<LongCommand, 'id' | 'command' | 'known'> & {
  says: string
  /** Why it has no effect now. */
  note?: string | undefined
}

/** The commands of a list, each with its Remove. When one goes, the keyboard stays in the list. */
export function CommandRows({
  rows,
  suffix = '',
  busy,
  remove,
  empty,
}: {
  rows: readonly Row[]
  /** After the command in the name of its button. */
  suffix?: string
  busy: boolean
  remove: (id: string) => void
  empty: ReactNode
}) {
  const place = useRef<HTMLDivElement>(null)
  const going = useRef<{ id: string; at: number } | null>(null)
  useEffect(() => {
    if (busy || !going.current || rows.some(({ id }) => id === going.current?.id)) return
    const buttons = place.current?.querySelectorAll('button') ?? []
    ;(buttons[Math.min(going.current.at, buttons.length - 1)] ?? place.current)?.focus()
    going.current = null
  }, [rows, busy])
  return (
    <div ref={place} tabIndex={-1} role="group" aria-label="The list" className="bold-lw-list">
      {rows.length === 0 ? (
        <p className="muted">{empty}</p>
      ) : (
        <ul className="bold-lw-commands">
          {rows.map(({ id, command, known, says, note }, at) => (
            <li key={id}>
              <div>
                <code>{command}</code>
                <span className="small muted">{says}</span>
                {note !== undefined && <span className="small">{note}</span>}
                {!known && <span className="small bold-lw-unknown">{UNKNOWN}</span>}
              </div>
              <button
                type="button"
                className="btn sm"
                aria-label={`Remove ${command}${suffix}`}
                disabled={busy}
                onClick={() => {
                  going.current = { id, at }
                  remove(id)
                }}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
