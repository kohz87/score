import { StateEffect, StateField, type Text } from '@codemirror/state'
import { Decoration, EditorView } from '@codemirror/view'
import { fromOutside } from '../../../components/code-editor-lines.ts'

// The lines that an agent, or anybody else, changed on the disk under the reader (RT.U4-13): marked until the person writes in
// the file or asks for something new. Taken back on the disk, the marks go too.

interface Fresh {
  /** The text before the first of these changes; null when nothing is marked against it. */
  before: string | null
  /** Where each marked line begins, in order. */
  starts: readonly number[]
}
const NONE: Fresh = { before: null, starts: [] }
/** More than so many pairs of lines aren't compared one by one. */
const MOST_PAIRS = 1_000_000

/** Which lines of `now`, from 0, aren't in `before`, in order. A line that was only removed has none. */
export function changedLines(before: readonly string[], now: readonly string[]): number[] {
  let start = 0
  while (start < before.length && start < now.length && before[start] === now[start]) start++
  let end = 0
  const most = Math.min(before.length, now.length) - start
  while (end < most && before[before.length - 1 - end] === now[now.length - 1 - end]) end++
  const old = before.slice(start, before.length - end)
  const mine = now.slice(start, now.length - end)
  const all = mine.map((_, at) => start + at)
  if (old.length === 0 || old.length * mine.length > MOST_PAIRS) return all
  // How many lines from here on are the same in both, by the longest way through.
  const wide = mine.length + 1
  const same = new Uint32Array((old.length + 1) * wide)
  for (let i = old.length - 1; i >= 0; i--)
    for (let j = mine.length - 1; j >= 0; j--)
      same[i * wide + j] =
        old[i] === mine[j]
          ? same[(i + 1) * wide + j + 1]! + 1
          : Math.max(same[(i + 1) * wide + j]!, same[i * wide + j + 1]!)
  const found: number[] = []
  let [i, j] = [0, 0]
  while (j < mine.length) {
    if (i < old.length && old[i] === mine[j]) [i, j] = [i + 1, j + 1]
    else if (i < old.length && same[(i + 1) * wide + j]! >= same[i * wide + j + 1]!) i++
    else found.push(start + j++)
  }
  return found
}

const linesOf = (doc: Text) => doc.toString().split('\n')
const settle = StateEffect.define<null>()

export const freshLines = StateField.define<Fresh>({
  create: () => NONE,
  update(was, tr) {
    if (tr.effects.some((effect) => effect.is(settle))) return NONE
    if (!tr.docChanged) return was
    if (tr.annotation(fromOutside)) {
      const before = was.before ?? tr.startState.doc.toString()
      const now = changedLines(before.split('\n'), linesOf(tr.newDoc))
      if (tr.newDoc.toString() === before) return NONE
      return { before, starts: now.map((line) => tr.newDoc.line(line + 1).from) }
    }
    if (was.starts.length === 0) return NONE
    const starts = was.starts.map((at) => tr.newDoc.lineAt(tr.changes.mapPos(at)).from)
    return { before: null, starts: [...new Set(starts)] }
  },
  provide: (field) =>
    EditorView.decorations.from(field, ({ starts }) =>
      Decoration.set(starts.map((at) => mark.range(at))),
    ),
  toJSON: (value) => value,
  fromJSON: (value) => value as Fresh,
})
const mark = Decoration.line({ class: 'cm-fresh' })

/** What was changed has been seen: the person asks for the next thing. */
export const settleLines = (view: EditorView) => view.dispatch({ effects: settle.of(null) })
