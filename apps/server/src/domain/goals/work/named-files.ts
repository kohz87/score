import type { DatabaseSync } from 'node:sqlite'
import { goalRow, updateGoal, type GoalRow } from '../store.ts'
import type { SavedPlace } from './place.ts'
import { noteFiles, noteMerged, noteTrouble, openStep, stepHears, workOfGoal } from './store.ts'

// "It's another file, save it": the person lets the name of a file go that was once brought along (decision 248).

/** The person let its name go: nothing is told of it any more, in no round. */
function noteFreed(sqlite: DatabaseSync, goalId: string, path: string): void {
  const without = (what: string) =>
    `${what} = (SELECT json_group_array(json(value)) FROM json_each(${what}) WHERE value ->> 'path' != ?1)`
  sqlite
    .prepare(`UPDATE goal_work SET ${without('not_saved')}, ${without('held')} WHERE goal_id = ?2`)
    .run(path, goalId)
  sqlite
    .prepare(`UPDATE goal_round_ends SET ${without('not_saved')} WHERE goal_id = ?2`)
    .run(path, goalId)
}

/** `was`: the goal when the person pressed. `before`: the newest commit until then. */
export function nameIsFree(
  sqlite: DatabaseSync,
  was: Pick<GoalRow, 'id' | 'state'>,
  path: string,
  { saved, before }: { saved: SavedPlace; before: string | null },
  now: string,
): void {
  const { id } = was
  const { state } = goalRow(sqlite, id)
  const isHeld = workOfGoal(sqlite, id)?.held.some((one) => one.path === path) === true
  // While it runs, what works on it looks by itself.
  if (state === was.state && (state === 'paused' || state === 'ended')) noteFiles(sqlite, id, saved)
  if (state === 'ended' && saved.commit !== before) noteMerged(sqlite, id, null)
  noteFreed(sqlite, id, path)
  // It was paused for this file alone, and its agent was going to be told to take it out.
  if (state !== 'paused' || !isHeld || saved.isGrave || saved.trouble) return
  noteTrouble(sqlite, id, false)
  updateGoal(sqlite, id, { pause_note: `${path} is another file, so it may stay. You can go on.` }, now) // prettier-ignore
  const step = openStep(sqlite, id)
  if (step?.state === 'next')
    stepHears(sqlite, step, `${step.input}\n\nThe person has decided since: ${path} is another file than the one that was brought along. Leave it in the commits.`) // prettier-ignore
}
