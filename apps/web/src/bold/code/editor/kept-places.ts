import { foldState } from '@codemirror/language'
import { historyField } from '@codemirror/commands'
import type { EditorView } from '@codemirror/view'
import type { KeptPlace } from '../../../components/CodeEditor.tsx'
import { freshLines } from './fresh-lines.ts'

// Where the person was in each open file, what they folded and what they can undo, for as long as the window lives: another tab
// or page and back is not a new start. The text itself is tabs-session.ts's.

export const KEPT_FIELDS = { history: historyField, folds: foldState, fresh: freshLines }
const MOST = 20
const places = new Map<string, KeptPlace>()

export function keepPlace(name: string, view: EditorView): void {
  places.delete(name)
  places.set(name, { state: view.state.toJSON(KEPT_FIELDS), scroll: view.scrollSnapshot() })
  for (const oldest of places.keys()) {
    if (places.size <= MOST) break
    places.delete(oldest)
  }
}
export const placeKept = (name: string): KeptPlace | undefined => places.get(name)
/** The files of one folder that aren't open any more: what was given up there doesn't come back with an undo. */
export function forgetPlaces(start: string, open: ReadonlySet<string>): void {
  for (const name of places.keys())
    if (name.startsWith(start) && !open.has(name)) places.delete(name)
}
