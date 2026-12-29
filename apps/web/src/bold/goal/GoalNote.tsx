import type { GoalFile, GoalView, GoalWork } from '@score/contract'
import { useId, useState } from 'react'
import { useGoal } from './goal-queries.ts'
import { useGoalRound, useGoalWorkRead } from './goal-work-queries.ts'
import { GoalAnswer } from './GoalAnswer.tsx'
import { GoalClean } from './GoalClean.tsx'
import { GoalFindings } from './GoalFindings.tsx'
import { foundWords } from './goal-findings-model.ts'
import { GoalHome } from './GoalHome.tsx'
import { GoalNamed } from './GoalNamed.tsx'
import { GoalLines } from './GoalLines.tsx'
import { GoalUse } from './GoalUse.tsx'
import { Chevron } from './goal-parts.tsx'
import { filesWords, lasted } from './goal-words.ts'
import './goal.css'
import './goal-form.css'
import './goal-work.css'

/** What Score puts into the chat while a goal is worked on: a line for each round, and a card at the end. */
export const GoalNote = ({ goalId, round }: { goalId: string; round: number | null }) =>
  round === null ? <GoalEnd goalId={goalId} /> : <GoalRoundLine goalId={goalId} round={round} />

/** One line for all rounds that are over, where the newest one ended: the older ones fold into it. */
function GoalRoundLine({ goalId, round }: { goalId: string; round: number }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const { rounds, round: done, failed, findings } = useGoalRound(goalId, round)
  if (!done)
    return (
      <p className="goal-quiet">
        Round {round}
        {failed && ': couldn’t load what was done.'}
      </p>
    )
  if (rounds.some((one) => one.round > round)) return <span className="goal-earlier" hidden />
  const first = rounds[0]!.round
  return (
    <div className="goal-round">
      <button
        type="button"
        className="goal-round-head"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        <b>{first === round ? `Round ${round}` : `Rounds ${first} to ${round}`}</b>{' '}
        <span className="goal-round-line">{open ? '' : done.words.trim().split('\n')[0]}</span>
        <Chevron />
      </button>
      {!open && <GoalNamed goalId={goalId} files={done.notSaved} />}
      {open && (
        <div id={id}>
          {rounds.map((one) => (
            <div key={one.round} className="goal-round-one">
              {first !== round && <h3>Round {one.round}</h3>}
              <p className="goal-words">{one.words || 'It said nothing about this round.'}</p>
              <p className="goal-quiet">
                {[
                  one.endedAt === null ? '' : lasted(one.startedAt, one.endedAt),
                  filesWords(one.files),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <GoalFindings findings={findings.filter((finding) => finding.round === one.round)} />
              <GoalNamed goalId={goalId} files={one.notSaved} />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function GoalEnd({ goalId }: { goalId: string }) {
  const { data: goal } = useGoal(goalId)
  const { work, failed } = useGoalWorkRead(goalId)
  // What was read while it worked has no answer yet. The card comes when all of it is there, so it doesn't grow by itself.
  if (!goal?.ended || (work?.answer === undefined && !failed))
    return <p className="goal-quiet">Opening the goal…</p>
  return (
    <GoalEnded
      goal={goal}
      files={work?.files ?? []}
      left={work?.filesLeft ?? 0}
      copy={work?.copy ?? null}
      behind={work?.leftBehind ?? []}
      notSaved={work?.notSaved ?? []}
      held={work?.held ?? []}
      use={work?.use ?? null}
      findings={work?.findings ?? []}
      answer={work?.answer ?? null}
      chat={work?.chat ?? null}
    />
  )
}

const titleOf = ({ lines, ended }: GoalView): string => {
  const met = ended!.outcome === 'met'
  if (lines.length === 0) return met ? 'Done' : 'Ended'
  const count = lines.filter(({ state }) => state === 'met').length
  return met ? 'Goal met' : `Ended, ${count} of ${lines.length} met`
}

export function GoalEnded({
  goal,
  files,
  left,
  copy,
  behind = [],
  notSaved = [],
  held = [],
  use = null,
  findings = [],
  answer = null,
  chat = null,
}: {
  goal: GoalView
  files: readonly GoalFile[]
  left: number
  copy: GoalWork['copy']
  behind?: readonly string[]
  notSaved?: GoalWork['notSaved']
  held?: GoalWork['held']
  use?: GoalWork['use']
  findings?: GoalWork['findings']
  answer?: GoalWork['answer']
  chat?: GoalWork['chat']
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const { ended, startedAt, round, lines } = goal
  const ran = lines.some(({ kind, state }) => kind === 'command' && state === 'met')
  const count = files.length + left
  const isMet = ended!.outcome === 'met'
  const title = isMet && answer?.round === round ? null : `Last answer, in round ${answer?.round}`
  return (
    <section className="goal-card" aria-label={titleOf(goal)}>
      <div>
        <div className="goal-head">
          <h2>{titleOf(goal)}</h2>
          <span className="goal-quiet">
            {round} {round === 1 ? 'round' : 'rounds'}
            {startedAt && ` · ${lasted(startedAt, ended!.at)}`}
          </span>
        </div>
        {/* When it is met that is what the round says, in the line above the card. */}
        {ended!.note && !(answer && !title) && <p className="goal-words">{ended!.note}</p>}
      </div>
      <GoalAnswer goalId={goal.id} {...{ answer, title, chat }} />
      {lines.length > 0 && (
        <div>
          <h3>Done when</h3>
          {ran && <p className="goal-quiet">Score ran the commands after the last change.</p>}
          <GoalLines lines={lines} />
        </div>
      )}
      {findings.length > 0 && (
        <div>
          <h3>{foundWords(findings)}</h3>
          <GoalFindings findings={findings} over />
        </div>
      )}
      {count > 0 && (
        <div className="goal-folds">
          <button
            type="button"
            className="goal-fold-head"
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            onClick={() => setOpen(!open)}
          >
            <span className="goal-fold-label">{filesWords(count)}</span>
            <Chevron />
          </button>
          {open && (
            <div id={id}>
              <GoalFiles files={files} left={left} />
            </div>
          )}
        </div>
      )}
      <LeftBehind names={behind} />
      <GoalNamed goalId={goal.id} files={notSaved} />
      <GoalNamed goalId={goal.id} files={held} held />
      <GoalUse use={use} over />
      {copy && count > 0 && <GoalHome key={copy.mergedInto} goalId={goal.id} copy={copy} />}
      <GoalClean goalId={goal.id} copy={copy} />
    </section>
  )
}

export function GoalFiles({ files, left }: { files: readonly GoalFile[]; left: number }) {
  return (
    <ul className="goal-files">
      {files.map(({ path, added, removed }) => (
        <li key={path}>
          <span className="goal-mono">{path}</span>
          <span className="goal-quiet">
            {added === null || removed === null
              ? 'not a text'
              : [`+${added}`, removed ? `−${removed}` : ''].filter(Boolean).join(' ')}
          </span>
        </li>
      ))}
      {left > 0 && (
        <li className="goal-quiet">
          {left} more {left === 1 ? 'file' : 'files'}
        </li>
      )}
    </ul>
  )
}

/** Score never commits a sub-agent's own folder, so what was left there has to be said. */
export const LeftBehind = ({ names }: { names: readonly string[] }) =>
  names.length === 0 ? null : (
    <p className="goal-words">
      A sub-agent’s work was left in <span className="goal-mono">{names.join(', ')}</span> in the
      goal’s copy. It isn’t among the changed files.
    </p>
  )
