import {
  GitBranchNameSchema,
  type AgentSummary,
  type CodeAsk,
  type GitState,
} from '@score/contract'
import { useId, useState } from 'react'
import { agentDisplayName } from '../bold-agents.ts'
import { MoveFrame } from '../move-from-hermes/MoveFrame.tsx'
import { lastRemote, sameOpen } from './ask-model.ts'
import { AskRow } from './AskRow.tsx'
import { quoted, written } from './code-words.ts'
import { aheadWords } from './git-model.ts'
import type { GitActs } from './use-git-acts.ts'

const NEW = 'new'
const NONE = 'none'
const BRANCH = 'at:'

/** The branch, what is ahead of the remote, and the two buttons that ask before anything leaves or comes. */
export function BranchCard({
  folder,
  git,
  acts,
  waits,
  asks,
  agent,
  onAsk,
  onDraft,
}: {
  /** The folder's ref. */
  folder: string
  git: GitState
  acts: GitActs
  waits: boolean
  asks: readonly CodeAsk[]
  /** Who can be asked for help here. */
  agent: AgentSummary | undefined
  onAsk: (id: string) => void
  onDraft: (words: string) => void
}) {
  const { branch, head, remote } = git
  const [naming, setNaming] = useState(false)
  const last = lastRemote(asks, folder)
  const all = branch === null || git.branches.includes(branch) ? git.branches : [branch, ...git.branches] // prettier-ignore
  async function press(way: 'push' | 'pull') {
    if (waits || branch === null) return
    const open = sameOpen(asks, { kind: way, ref: folder, branch, head })
    const id = open?.id ?? (await acts.ask(way, branch, head))
    if (id !== null) onAsk(id)
  }
  const both = git.ahead > 0 && git.behind > 0
  return (
    <section className="card code-card" aria-label="Branch">
      <div className="code-branch-row">
        <span aria-hidden="true">⎇</span>
        <select
          className="code-select"
          aria-label="Branch"
          aria-disabled={waits || undefined}
          value={branch === null ? NONE : BRANCH + branch}
          onChange={({ target: { value } }) => {
            if (waits) return
            if (value === NEW) setNaming(true)
            else if (value !== NONE) void acts.switchTo(value.slice(BRANCH.length), false, head)
          }}
        >
          {branch === null && <option value={NONE}>No branch</option>}
          {all.map((one) => (
            <option key={one} value={BRANCH + one}>
              {written(one)}
            </option>
          ))}
          <option value={NEW}>New branch…</option>
        </select>
      </div>
      {branch === null ? (
        <p>A commit is checked out by itself. Choose a branch, or make a new one from here.</p>
      ) : remote === null ? (
        <p>This repository has no remote, so there is nowhere to push to or pull from.</p>
      ) : (
        <div className="code-branch-row">
          <span className="code-quiet code-grow">{aheadWords(git)}</span>
          {(['pull', 'push'] as const).map((way) => (
            <button
              key={way}
              type="button"
              className="code-pill"
              aria-disabled={waits || undefined}
              onClick={() => void press(way)}
            >
              {acts.busy === way ? 'Looking…' : way === 'pull' ? 'Pull' : 'Push'}
            </button>
          ))}
          <span className="code-quiet">
            Pull brings the remote’s new commits here. Push sends yours there.
          </span>
        </div>
      )}
      {both && branch !== null && (
        <div className="code-both">
          <p>
            Both sides changed. The remote’s commits are in this folder already. Merge them into
            your branch, with an agent or in your own terminal, then push.
          </p>
          {agent && (
            <button
              type="button"
              className="code-pill"
              onClick={() =>
                onDraft(
                  `Please merge the remote’s commits into the branch ${quoted(branch)} in this folder, and keep what both sides changed. Commit the merge, but don’t push it.`,
                )
              }
            >
              Ask {agentDisplayName(agent)} to merge them
            </button>
          )}
        </div>
      )}
      {last && <AskRow ask={last} onLook={() => onAsk(last.id)} />}
      {naming && (
        <NewBranch
          onClose={() => setNaming(false)}
          onMake={async (name) => {
            setNaming(false)
            await acts.switchTo(name, true, head)
          }}
        />
      )}
    </section>
  )
}

function NewBranch({
  onMake,
  onClose,
}: {
  onMake: (name: string) => Promise<void>
  onClose: () => void
}) {
  const [name, setName] = useState('')
  const form = useId()
  const ready = GitBranchNameSchema.safeParse(name.trim()).success
  return (
    <MoveFrame
      title="New branch"
      onClose={onClose}
      foot={
        <>
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form={form} className="btn primary" disabled={!ready}>
            Make it
          </button>
        </>
      }
    >
      <form
        id={form}
        className="code-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (ready) void onMake(name.trim())
        }}
      >
        <label>
          <span>Name</span>
          <input
            className="field"
            autoFocus
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            maxLength={200}
            placeholder="fix/feed-order"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <p>It starts from here and takes your changes with it. A name has no spaces.</p>
      </form>
    </MoveFrame>
  )
}
