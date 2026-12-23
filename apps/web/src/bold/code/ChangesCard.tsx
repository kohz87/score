import type { AgentSummary, GitChange, GitState } from '@score/contract'
import { useState } from 'react'
import { MoveFrame } from '../move-from-hermes/MoveFrame.tsx'
import { mayHoldKey, nameOf, written } from './code-words.ts'
import { CommitForm } from './CommitForm.tsx'
import { DiscardedRows } from './DiscardedRows.tsx'
import { allTicked, forAll, isHandsOff, shownCount } from './git-model.ts'
import type { FolderKey } from './tabs-model.ts'
import { LETTERS } from './use-code-tree.ts'
import type { GitActs } from './use-git-acts.ts'

/** The changed files, each with a tick to stage it, and the commit. */
export function ChangesCard({
  folder,
  git,
  acts,
  waits,
  agent,
  diff,
  onDiff,
  onDraft,
}: {
  folder: FolderKey
  git: GitState
  acts: GitActs
  waits: boolean
  agent: AgentSummary | undefined
  /** The file whose changes are shown in the middle. */
  diff: string | null
  onDiff: (change: GitChange) => void
  onDraft: (words: string) => void
}) {
  const { changes, notShown, head } = git
  const [all, setAll] = useState(false)
  const [question, setQuestion] = useState<{ what: 'key' | 'discard'; change: GitChange } | null>(
    null,
  )
  const shown = changes.slice(0, shownCount(changes, all))
  const left = changes.length - shown.length
  function tick(change: GitChange, on: boolean) {
    if (on && mayHoldKey(change.path)) setQuestion({ what: 'key', change })
    else acts.tick([change], on, head)
  }
  const ticked = allTicked(changes)
  function tickAll(on: boolean) {
    const those = on
      ? forAll(changes).filter(({ unstaged }) => unstaged)
      : changes.filter((change) => change.staged && !isHandsOff(change))
    acts.tick(those, on, head)
    const keys = changes.filter((one) => mayHoldKey(one.path) && one.unstaged && !isHandsOff(one))
    if (on && keys.length > 0)
      acts.tell(
        keys.length === 1
          ? `“${written(nameOf(keys[0]!.path))}” isn’t staged, for it may hold a key. Tick it by itself.`
          : `${keys.length} files aren’t staged, for they may hold a key. Tick them one by one.`,
      )
  }
  return (
    <section className="card code-card" aria-label="Changes">
      <h3>
        Changes <span className="code-quiet">{changes.length + notShown}</span>
      </h3>
      {changes.length === 0 && notShown === 0 && <p>No changes.</p>}
      {ticked !== null && (
        <label className="code-all">
          <span className="code-change-tick">
            <input
              type="checkbox"
              checked={ticked === true}
              aria-disabled={waits || undefined}
              ref={(box) => {
                if (box) box.indeterminate = ticked === 'some'
              }}
              onChange={() => !waits && tickAll(ticked !== true)}
            />
          </span>
          <span className="code-grow">
            All{' '}
            <span className="code-quiet">
              Ticked files are staged: they go into your next commit.
            </span>
          </span>
        </label>
      )}
      <ul className="code-changes">
        {shown.map((change) => (
          <ChangeRow
            key={change.path}
            change={change}
            ticked={acts.ticks.get(change.path)}
            waits={waits}
            on={diff === change.path}
            onTick={(on) => tick(change, on)}
            onDiff={() => onDiff(change)}
            onDiscard={() => setQuestion({ what: 'discard', change })}
          />
        ))}
      </ul>
      {left > 0 && (
        <button type="button" className="code-pill" onClick={() => setAll(true)}>
          Show {left} more
        </button>
      )}
      {notShown > 0 && (
        <p>
          {notShown === 1 ? 'One more file is' : `${notShown} more files are`} changed that can’t be
          shown here.
        </p>
      )}
      <DiscardedRows {...{ folder, acts, waits }} />
      <CommitForm {...{ folder, git, acts, waits, agent, onDraft }} />
      {question?.what === 'key' && (
        <MoveFrame
          title="This file may hold a key"
          onClose={() => setQuestion(null)}
          foot={
            <>
              <button type="button" className="btn" onClick={() => setQuestion(null)}>
                Don’t stage it
              </button>
              <button
                type="button"
                className="btn ghost"
                onClick={() => {
                  acts.tick([question.change], true, head)
                  setQuestion(null)
                }}
              >
                Stage it anyway
              </button>
            </>
          }
        >
          <code className="code-block">{written(question.change.path)}</code>
          <p>
            Its name says so. Once it is committed it stays in the history, and a push sends it to
            everyone who can read the remote.
          </p>
        </MoveFrame>
      )}
      {question?.what === 'discard' && (
        <MoveFrame
          title="Discard these changes?"
          onClose={() => setQuestion(null)}
          foot={
            <>
              <button type="button" className="btn ghost" onClick={() => setQuestion(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn danger"
                onClick={() => {
                  setQuestion(null)
                  void acts.discard(question.change, head)
                }}
              >
                Discard
              </button>
            </>
          }
        >
          <code className="code-block">{written(question.change.path)}</code>
          <p>
            {question.change.kind === 'added'
              ? 'The file is new, so it is taken away.'
              : 'The file goes back to the last commit, staged or not.'}{' '}
            You can undo this for 7 days.
          </p>
        </MoveFrame>
      )}
    </section>
  )
}

function ChangeRow({
  change,
  ticked,
  waits,
  on,
  onTick,
  onDiff,
  onDiscard,
}: {
  change: GitChange
  /** What the person pressed, while it is on its way. */
  ticked: boolean | undefined
  waits: boolean
  on: boolean
  onTick: (on: boolean) => void
  onDiff: () => void
  onDiscard: () => void
}) {
  const { path, kind, staged, unstaged, submodule } = change
  const [letter, word] = LETTERS[kind]
  const name = written(path)
  const off = isHandsOff(change)
  // The server opens no file with such a name, so there are no changes to show and none to discard.
  const secret = mayHoldKey(path)
  const partly = ticked === undefined && staged && unstaged
  return (
    <li className="code-change" data-on={on || undefined}>
      {off ? (
        <span className="code-change-tick" />
      ) : (
        <label className="code-change-tick">
          <input
            type="checkbox"
            aria-label={`Stage ${name}`}
            checked={ticked ?? (staged && !unstaged)}
            ref={(box) => {
              if (box) box.indeterminate = partly
            }}
            onChange={(event) => onTick(event.target.checked)}
          />
        </label>
      )}
      {submodule || secret ? (
        <span className="code-path">
          {name}
          <span className="code-quiet">
            {submodule ? 'a repository of its own' : 'may hold a key, so Score doesn’t open it'}
          </span>
        </span>
      ) : (
        <button type="button" className="code-path" aria-pressed={on} onClick={onDiff}>
          {name}
          {partly && <span className="code-quiet">changed again since it was staged</span>}
        </button>
      )}
      <span className="code-letter" data-kind={kind} title={word}>
        <span aria-hidden="true">{letter}</span>
        <span className="sr-only">{word}</span>
      </span>
      {off || secret ? (
        // The letters stay in one column.
        <span className="code-icon" />
      ) : (
        <button
          type="button"
          className="code-icon"
          title="Discard"
          aria-label={`Discard changes to ${name}`}
          aria-disabled={waits || undefined}
          onClick={() => !waits && onDiscard()}
        >
          ↺
        </button>
      )}
    </li>
  )
}
