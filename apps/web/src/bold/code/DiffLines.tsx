import { useMemo, useState } from 'react'
import { diffRows, type DiffRow } from '../../routes/chat/diff-lines.ts'
import { unseen } from './code-words.ts'

const SHOWN = 2_000
const SIGN: Record<DiffRow['kind'], string> = { add: '+', del: '−', same: ' ', gap: '⋯', note: ' ' }
const SAID: Partial<Record<DiffRow['kind'], string>> = { add: 'added', del: 'removed' }

/** The lines of a unified diff with their numbers. A sign says what a colour says. */
export function DiffLines({ diff }: { diff: string }) {
  const [all, setAll] = useState(false)
  const rows = useMemo(() => diffRows(diff), [diff])
  if (rows === null)
    return (
      <p className="code-note">
        No line was changed: the file is empty, or only its name or its rights are different.
      </p>
    )
  const windows = rows.every(({ kind, text }) => !SAID[kind] || text.endsWith('\r'))
  return (
    <div className="code-diff-lines" tabIndex={0} role="group" aria-label="Lines">
      <div className="code-diff-in">
        {rows.slice(0, all ? rows.length : SHOWN).map(({ kind, n, text }, at) => (
          <div key={at} data-kind={kind}>
            <span className="code-diff-no">{n}</span>
            <span className="code-diff-sign" aria-hidden="true">
              {SIGN[kind]}
            </span>
            {SAID[kind] && <span className="sr-only">{SAID[kind]}: </span>}
            {unseen(windows ? text.replace(/\r$/, '') : text)}
          </div>
        ))}
      </div>
      {!all && rows.length > SHOWN && (
        <button type="button" className="code-pill" onClick={() => setAll(true)}>
          Show {rows.length - SHOWN} more lines
        </button>
      )}
    </div>
  )
}
