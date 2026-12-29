import type { GoalFinding } from '@score/contract'
import { useId, useState } from 'react'
import { StepPicture } from '../../routes/chat/StepPicture.tsx'
import { Chevron } from './goal-parts.tsx'
import { findingState, SEVERITY } from './goal-findings-model.ts'
import './goal-findings.css'

/** What agents saw to be wrong in the app of a goal (decision 251): a line each, that opens to the pictures and the steps. */
export function GoalFindings({
  findings,
  over = false,
}: {
  findings: readonly GoalFinding[]
  /** The goal has ended. */
  over?: boolean
}) {
  return (
    <ul className="goal-finds">
      {findings.map((finding) => (
        <Finding key={finding.n} finding={finding} over={over} />
      ))}
    </ul>
  )
}

const mediaIdOf = (picture: string) =>
  decodeURIComponent(picture.slice(picture.lastIndexOf('/') + 1))

function Finding({ finding, over }: { finding: GoalFinding; over: boolean }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const { severity, title, page, width, steps, shouldBe, picture, seen, by } = finding
  return (
    <li>
      <button
        type="button"
        className="goal-find"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        <span className="goal-find-weight" data-severity={severity}>
          {SEVERITY[severity]}
        </span>
        <span className="goal-find-title">{title}</span>
        <span className="goal-find-state goal-quiet">
          {findingState(finding, over)}
          <Chevron />
        </span>
      </button>
      {open && (
        <div id={id} className="goal-find-body">
          <div className="goal-find-pictures">
            <figure>
              <StepPicture mediaId={mediaIdOf(picture)} />
              <figcaption className="goal-quiet">{seen ? 'Before' : `Seen by ${by}`}</figcaption>
            </figure>
            {seen && (
              <figure>
                <StepPicture mediaId={mediaIdOf(seen.picture)} />
                <figcaption className="goal-quiet">
                  After, seen by {seen.by} in round {seen.round}
                </figcaption>
              </figure>
            )}
          </div>
          <dl>
            <dt>Where</dt>
            <dd>
              {page}, {width} px wide
            </dd>
            <dt>Steps</dt>
            <dd>{steps}</dd>
            <dt>Should be</dt>
            <dd>{shouldBe}</dd>
          </dl>
        </div>
      )}
    </li>
  )
}
