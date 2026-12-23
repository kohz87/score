import type { GitChange } from '@score/contract'
import { useMemo, useState } from 'react'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { ApiError } from '../../data/api.ts'
import { diffRows, type DiffRow } from '../../routes/chat/diff-lines.ts'
import { useDiff } from './code-queries.ts'
import { unseen, written } from './code-words.ts'
import type { FolderKey } from './tabs-model.ts'
import './code-diff.css'

const SHOWN = 2_000
const SIGN: Record<DiffRow['kind'], string> = { add: '+', del: '−', same: ' ', gap: '⋯', note: ' ' }
const SAID: Partial<Record<DiffRow['kind'], string>> = { add: 'added', del: 'removed' }
const INSTEAD = {
  binary: 'This file isn’t text, so its changes can’t be shown.',
  too_large: 'These changes are too large to show here.',
  submodule: 'This is a repository of its own inside the folder. Code leaves it alone.',
}

/** What was changed in one file, in the place of the editor. A sign says what a colour says. */
export function DiffView({
  folder,
  path,
  staged,
  change,
  onStaged,
  onBack,
}: {
  folder: FolderKey
  path: string
  /** The staged changes, or those that aren't. */
  staged: boolean
  /** As it stands in the list now; undefined when it has no changes any more. */
  change: GitChange | undefined
  onStaged: (staged: boolean) => void
  onBack: () => void
}) {
  // What was only staged when it was opened may be only unstaged now: then the other half is shown.
  const both = change !== undefined && change.staged && change.unstaged
  const half = change === undefined || both ? staged : change.staged
  const diff = useDiff(folder, path, half)
  const [all, setAll] = useState(false)
  const text = diff.data?.kind === 'text' ? diff.data.diff : null
  const rows = useMemo(() => (text === null ? null : diffRows(text)), [text])
  const windows = rows?.every(({ kind, text }) => !SAID[kind] || text.endsWith('\r')) ?? false
  const over = diff.error instanceof ApiError && diff.error.status === 404
  return (
    <section className="code-diff" aria-label={`Changes of ${written(path)}`}>
      <div className="code-diff-head">
        <h2>
          <span className="code-diff-path">{written(path)}</span>
          {/* The dot stays with the name. */}
          <span>{'\u00a0· changes'}</span>
        </h2>
        {both && (
          <div className="seg code-seg" role="group" aria-label="Which changes">
            {[false, true].map((one) => (
              <button
                key={String(one)}
                type="button"
                className={half === one ? 'on' : undefined}
                aria-pressed={half === one}
                onClick={() => onStaged(one)}
              >
                {one ? 'Staged' : 'Not staged'}
              </button>
            ))}
          </div>
        )}
        <button type="button" className="code-pill" onClick={onBack}>
          Back to editor
        </button>
      </div>
      {over ? (
        <p className="code-note">There are no changes in this file any more.</p>
      ) : diff.isError ? (
        <LoadProblem
          className="code-note"
          error={diff.error}
          what="these changes"
          onRetry={() => void diff.refetch()}
        />
      ) : !diff.data ? (
        <p className="code-note" role="status">
          Loading…
        </p>
      ) : diff.data.kind !== 'text' ? (
        <p className="code-note">{INSTEAD[diff.data.kind]}</p>
      ) : rows === null ? (
        <p className="code-note">
          No line was changed: the file is empty, or only its name or its rights are different.
        </p>
      ) : (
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
      )}
    </section>
  )
}
