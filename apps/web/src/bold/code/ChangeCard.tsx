import type { Message } from '@score/contract'
import { useState } from 'react'
import { Link } from 'react-router'
import { newId } from '../../data/ids.ts'
import { useCodeHere } from './agent/code-here.ts'
import { mayHaveChanged, useChanges, useRunFile } from './change-queries.ts'
import { codeLink } from './code-links.ts'
import { nameOf, sentenceOf, unseen, written } from './code-words.ts'
import './change-card.css'
import './diff-colors.css'

/** Under an agent's message: the files its run changed, the way to them in Code, and undoing them. */
export function ChangeCard({ message, readOnly }: { message: Message; readOnly: boolean }) {
  return mayHaveChanged(message) ? <Changes messageId={message.id} readOnly={readOnly} /> : null
}

function Changes({ messageId, readOnly }: { messageId: string; readOnly: boolean }) {
  const { changes, turn } = useChanges(messageId)
  const beside = useCodeHere()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  // Nothing was changed, its steps were tidied away, or this Score has no Code: then there is nothing to say.
  if (!changes) return null
  const { count, files, folder, state, commands, reason } = changes
  const undone = state === 'undone'
  const first = files.find(({ inside }) => inside)
  const here = beside?.isHere(folder) ?? false
  async function press() {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      await turn(undone ? 'stands' : 'undone', newId())
    } catch (error) {
      setProblem(sentenceOf(error, 'That didn’t work. Look in Code.'))
    }
    setBusy(false)
  }
  const said = state === 'changed' ? 'Changed since. Look in Code.' : problem
  return (
    <section className="change-card" aria-label="Changed files">
      <div className="change-head">
        <b>{undone ? 'Changes undone' : `Changed ${count} ${count === 1 ? 'file' : 'files'}`}</b>
        {!beside && (
          <span className="change-names">{files.map(({ path }) => written(path)).join(' · ')}</span>
        )}
        {folder !== null && first && !here && (
          <Link className="btn sm ghost" to={codeLink(folder, first.path)}>
            Open in Code
          </Link>
        )}
        {!readOnly && (state === 'stands' || undone) && (
          <button
            type="button"
            className="btn sm ghost"
            aria-label={beside && !busy && !undone ? 'Undo these changes' : undefined}
            aria-disabled={busy || undefined}
            onClick={() => void press()}
          >
            {busy ? 'One moment…' : undone ? 'Redo' : beside ? 'Undo' : 'Undo these changes'}
          </button>
        )}
      </div>
      <p className="change-said" role="status" hidden={said === null}>
        {said}
      </p>
      {commands && (
        <p className="change-said code-quiet">Files changed by commands aren’t in this list.</p>
      )}
      {!readOnly && reason !== null && <p className="change-said code-quiet">{reason}</p>}
      {beside && (
        <ul className="change-rows">
          {files.map(({ path, inside, added, removed }) => (
            <li key={path}>
              <button
                type="button"
                title={written(path)}
                disabled={undone || !here || !inside}
                onClick={() => beside.onChanges(messageId, path)}
              >
                <span className="change-row-name">{written(nameOf(path))}</span>
                {added !== null && removed !== null && (
                  <>
                    <span className="change-plus">
                      <span className="sr-only">, added lines: </span>
                      <span aria-hidden="true">+</span>
                      {added}
                    </span>
                    <span className="change-minus">
                      <span className="sr-only">, removed lines: </span>
                      <span aria-hidden="true">−</span>
                      {removed}
                    </span>
                  </>
                )}
                {here && inside && <span className="change-see">See changes ›</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {!beside && !undone && files.some(({ lines }) => lines.length > 0) && (
        <div className="change-lines" role="group" aria-label="Changed lines" tabIndex={0}>
          {files.map(({ path, lines, more }) =>
            lines.length === 0 ? null : (
              <div key={path}>
                {count > 1 && <div className="change-file">{written(path)}</div>}
                {lines.map((line, at) => (
                  <div key={at} data-sign={line[0]}>
                    {unseen(line)}
                  </div>
                ))}
                {more && <div className="change-file">More lines in Code</div>}
              </div>
            ),
          )}
        </div>
      )}
    </section>
  )
}

/** For a file among a job's results. Nothing until it is known where it lies. */
export function OpenRunFile({ runId, path }: { runId: string | undefined; path: string }) {
  const place = useRunFile(runId, path)
  return place ? (
    <Link className="btn sm" to={codeLink(place.folder, place.path)}>
      Open in Code
    </Link>
  ) : null
}
