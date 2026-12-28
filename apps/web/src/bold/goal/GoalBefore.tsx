import type { GoalPlaceResponse, GoalWork } from '@score/contract'
import { useState } from 'react'
import { Fold, Tick } from './goal-parts.tsx'
import type { GoalForm } from './use-goal-form.ts'
import './goal-work.css'

const GROUPS = [
  {
    says: 'From the folders above the project. They go beside the copy, never into Git.',
    of: (path: string) => path.startsWith('/'),
  },
  {
    says: 'In the project, but not in Git. They are never committed.',
    of: (path: string) => !path.startsWith('/'),
  },
]

/** What the person should know before Start: about the folder, and which files its copy won't have. */
export function GoalBefore({ place, form }: { place: GoalPlaceResponse | null; form: GoalForm }) {
  const [open, setOpen] = useState(false)
  if (!place) return null
  const { notes, leftOut, leftOutMore } = place
  const bring = form.filled.orders.bring ?? []
  const set = (path: string, on: boolean) =>
    form.write((filled) => {
      const others = (filled.orders.bring ?? []).filter((one) => one !== path)
      return { ...filled, orders: { ...filled.orders, bring: on ? [...others, path] : others } }
    })
  return (
    <>
      {notes.length > 0 && (
        <ul className="goal-before">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
      {leftOut.length > 0 && (
        <div className="goal-folds">
          <Fold
            label="Not in its copy"
            summary={
              bring.length
                ? `${bring.length} ${bring.length === 1 ? 'comes' : 'come'} along`
                : `${leftOut.length}${leftOutMore ? ' or more' : ''}`
            }
            open={open}
            onToggle={() => setOpen(!open)}
          >
            <p className="goal-quiet">Tick what it needs. Score copies it once, at the start.</p>
            {GROUPS.map(({ says, of }) => {
              const paths = leftOut.filter(of)
              if (paths.length === 0) return null
              return (
                <div key={says} role="group" aria-label={says}>
                  <p className="goal-quiet">{says}</p>
                  <div className="goal-ticks">
                    {paths.map((path) => (
                      <Tick key={path} on={bring.includes(path)} onChange={(on) => set(path, on)}>
                        <span className="goal-mono">{path}</span>
                      </Tick>
                    ))}
                  </div>
                </div>
              )
            })}
            {leftOutMore && <p className="goal-quiet">There are more than are shown here.</p>}
          </Fold>
        </div>
      )}
    </>
  )
}

export const GoalFoot = ({ work }: { work: GoalWork | null }) => (
  <p className="goal-quiet goal-note">
    {work && !work.long && (
      <>Long work is off, so each step stops after {work.turnMinutes} minutes. </>
    )}
    No agent gets more access than it has on its page.
  </p>
)
