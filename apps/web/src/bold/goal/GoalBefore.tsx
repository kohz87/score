import type { GoalPlaceResponse, GoalWork } from '@score/contract'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { PlaceList, Tick } from './goal-parts.tsx'
import type { GoalForm } from './use-goal-form.ts'
import './goal-room.css'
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

const FILES = 'Not in its copy'
const STAYS =
  'Git doesn’t have these either, such as files with passwords and uploads. They stay in the project, and Score can’t bring them along.'

const moreOf = ({ first, places, files }: GoalPlaceResponse['stays']) => ({
  places: places - first.length,
  files: files - first.reduce((sum, { count }) => sum + count, 0),
})

/**
 * What the person should know before Start: about the folder, and which files its copy won't have. Links in the row of Git; what they
 * open lies over the card. All of it can come late, so nothing here may take room of its own.
 */
export function GoalBefore({ place, form }: { place: GoalPlaceResponse; form: GoalForm }) {
  const [open, setOpen] = useState<'notes' | 'files' | null>(null)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (open === null) return
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(null)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  const { notes, leftOut, leftOutMore, mayHoldKeys } = place
  const { bring = [], bringWithKeys = [] } = form.filled.orders
  // Another folder has other files, and what was ticked for the one before says nothing here.
  const come =
    leftOut.filter((path) => bring.includes(path)).length +
    mayHoldKeys.filter((path) => bringWithKeys.includes(path)).length
  const all = leftOut.length + mayHoldKeys.length + place.stays.places
  const link = (what: 'notes' | 'files', words: ReactNode) => (
    <button
      type="button"
      className="goal-link"
      data-opens={what}
      aria-expanded={open === what}
      onClick={() => setOpen(open === what ? null : what)}
    >
      {words}
    </button>
  )
  return (
    <div
      ref={root}
      className="goal-known"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || open === null) return
        event.stopPropagation()
        setOpen(null)
        root.current?.querySelector<HTMLElement>(`[data-opens="${open}"]`)?.focus()
      }}
    >
      {notes.length > 0 &&
        link('notes', `${notes.length} ${notes.length === 1 ? 'note' : 'notes'}`)}
      {all > 0 &&
        link(
          'files',
          // Short, for on a phone it shares a line with the notes and "Ready".
          `${FILES}: ${all - come}${leftOutMore ? '+' : ''}${come ? ` · ${come} ticked` : ''}`,
        )}
      {open === 'notes' && notes.length > 0 && (
        <div className="goal-box goal-lies" role="group" aria-label="Notes">
          <ul className="goal-before">
            {notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </div>
      )}
      {open === 'files' && all > 0 && (
        <div className="goal-box goal-lies" role="group" aria-label={FILES}>
          <Files {...{ place, form }} />
        </div>
      )}
    </div>
  )
}

function Files({ place, form }: { place: GoalPlaceResponse; form: GoalForm }) {
  const { leftOut, leftOutMore, mayHoldKeys, stays } = place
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
  return (
    <>
      {leftOut.length + mayHoldKeys.length > 0 && (
        <p className="goal-quiet">Tick what it needs. Score copies it once, at the start.</p>
      )}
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
      {stays.places > 0 && (
        <div role="group" aria-label={STAYS}>
          <p className="goal-quiet">{STAYS}</p>
          <PlaceList first={stays.first} more={moreOf(stays)} />
        </div>
      )}
    </>
  )
}

export const GoalFoot = ({
  work,
  elsewhere,
  lowDisk = null,
}: {
  work: GoalWork | null
  elsewhere: boolean
  /** Only when an agent of the card has a screen. */
  lowDisk?: GoalPlaceResponse['lowDisk'] | undefined
}) => (
  <p className="goal-quiet goal-note">
    {lowDisk && (
      <>
        This computer has {lowDisk.freeGb} GB of free disk space, and the screen needs{' '}
        {lowDisk.needsGb} GB. The goal waits until there is room.{' '}
      </>
    )}
    {work && !work.long && (
      <>Long work is off, so each step stops after {work.turnMinutes} minutes. </>
    )}
    {elsewhere
      ? 'Start it on a computer. The card waits here.'
      : 'No agent gets more access than it has on its page.'}
  </p>
)
