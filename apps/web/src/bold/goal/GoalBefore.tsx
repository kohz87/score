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

const KEYS =
  'These may hold a key or password. Score can’t tell, so look first: whoever gets one can use it. They are never committed.'

/** What the person should know before Start: about the folder, and which files its copy won't have. */
export function GoalBefore({
  place,
  form,
  still,
}: {
  place: GoalPlaceResponse | null
  form: GoalForm
  /** It is of another folder than the one that is looked at just now: only its room on the card is kept. */
  still: boolean
}) {
  const [open, setOpen] = useState(false)
  if (!place) return null
  const { notes, leftOut, leftOutMore, mayHoldKeys } = place
  const { bring = [], bringWithKeys = [] } = form.filled.orders
  const ticked = { bring, bringWithKeys }
  const set = (list: keyof typeof ticked, path: string, on: boolean) =>
    form.write((filled) => {
      const others = (filled.orders[list] ?? []).filter((one) => one !== path)
      return { ...filled, orders: { ...filled.orders, [list]: on ? [...others, path] : others } }
    })
  const groups = [
    ...GROUPS.map(({ says, of }) => ({ says, list: 'bring' as const, paths: leftOut.filter(of) })),
    { says: KEYS, list: 'bringWithKeys' as const, paths: mayHoldKeys },
  ]
  const come = bring.length + bringWithKeys.length
  const all = leftOut.length + mayHoldKeys.length
  return (
    <div className="goal-still" inert={still}>
      {notes.length > 0 && (
        <ul className="goal-before">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
      {all > 0 && (
        <div className="goal-folds">
          <Fold
            label="Not in its copy"
            summary={
              come
                ? `${come} ${come === 1 ? 'comes' : 'come'} along`
                : `${all}${leftOutMore ? ' or more' : ''}`
            }
            open={open}
            onToggle={() => setOpen(!open)}
          >
            <p className="goal-quiet">Tick what it needs. Score copies it once, at the start.</p>
            {groups.map(({ says, list, paths }) => {
              if (paths.length === 0) return null
              return (
                <div key={says} role="group" aria-label={says}>
                  <p className="goal-quiet">{says}</p>
                  <div className="goal-ticks">
                    {paths.map((path) => (
                      <Tick
                        key={path}
                        on={ticked[list].includes(path)}
                        onChange={(on) => set(list, path, on)}
                      >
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
    </div>
  )
}

export const GoalFoot = ({ work, elsewhere }: { work: GoalWork | null; elsewhere: boolean }) => (
  <p className="goal-quiet goal-note">
    {work && !work.long && (
      <>Long work is off, so each step stops after {work.turnMinutes} minutes. </>
    )}
    {elsewhere
      ? 'Start it on a computer. The card waits here.'
      : 'No agent gets more access than it has on its page.'}
  </p>
)
