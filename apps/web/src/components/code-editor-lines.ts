import { isolateHistory } from '@codemirror/commands'
import { CODE_LINES_MAX, CODE_LINES_MAX_CHARS } from '@score/contract'
import { Annotation, Compartment, EditorState, type Extension } from '@codemirror/state'
import { EditorView, gutter, GutterMarker, lineNumbers } from '@codemirror/view'

// What Code (RT.U4-7) adds to the shared editor: numbers and marks beside the lines, long lines that don't wrap, and a text
// that changes under the reader without moving the page. Editors that don't ask for it have none of it.

export interface CodeLines {
  /** Marked lines, from 1, with what the mark means. */
  marks: ReadonlyMap<number, string>
  /** A number or a mark was pressed. */
  onLine: (line: number) => void
  /** Where the cursor is, both from 1. */
  onCursor: (line: number, column: number) => void
  /** The lines the person has chosen something of; null when nothing is. */
  onChosen?: (lines: ChosenLines | null) => void
  readOnly: boolean
  /** Shows this place; a new object shows it again. */
  goTo?: Place | null
}
/** Whole lines, from 1. `text` has the first of them, as many as an agent is given. */
export interface ChosenLines {
  from: number
  to: number
  text: string
}
export interface Place {
  /** Null: the cursor stays, and the keyboard goes on in the text. */
  line: number | null
  column?: number | undefined
  /** So much of the line is chosen. */
  length?: number | undefined
  /** The keyboard stays where it is: a phone would lay its keys over the text. */
  quiet?: boolean | undefined
}

/** The text was changed on the disk, not in the editor. */
export const fromOutside = Annotation.define<true>()

export function chosenLines({ doc, selection }: EditorState): ChosenLines | null {
  const { from, to, empty } = selection.main
  if (empty) return null
  const first = doc.lineAt(from)
  const end = doc.lineAt(to)
  // Up to the start of a line: nothing of that one is chosen.
  const last = end.from === to && end.number > first.number ? doc.line(end.number - 1) : end
  const given = doc.line(Math.min(last.number, first.number + CODE_LINES_MAX - 1))
  const until = Math.min(given.to, first.from + CODE_LINES_MAX_CHARS)
  const text = doc.sliceString(first.from, until).toWellFormed()
  return { from: first.number, to: last.number, text }
}

class Mark extends GutterMarker {
  constructor(private readonly means: string) {
    super()
  }
  override eq(other: Mark) {
    return other.means === this.means
  }
  override toDOM() {
    const mark = document.createElement('span')
    mark.textContent = '💬'
    mark.title = this.means
    return mark
  }
}

export function codeLines(latest: () => CodeLines | undefined, first: CodeLines) {
  const marks = new Compartment()
  const locked = new Compartment()
  const press = (view: EditorView, block: { from: number }) => {
    latest()?.onLine(view.state.doc.lineAt(block.from).number)
    return true
  }
  const marked = (at: CodeLines['marks']): Extension => {
    const drawn = new Map([...at].map(([line, means]) => [line, new Mark(means)]))
    return gutter({
      class: 'cm-code-marks',
      lineMarker: (view, block) => drawn.get(view.state.doc.lineAt(block.from).number) ?? null,
      domEventHandlers: { mousedown: press },
    })
  }
  const lock = (readOnly: boolean) => EditorState.readOnly.of(readOnly)
  return {
    extensions: [
      lineNumbers({ domEventHandlers: { mousedown: press } }),
      marks.of(marked(first.marks)),
      locked.of(lock(first.readOnly)),
      EditorView.updateListener.of(({ selectionSet, docChanged, state }) => {
        if (!selectionSet && !docChanged) return
        const { head } = state.selection.main
        const { number, from } = state.doc.lineAt(head)
        latest()?.onCursor(number, head - from + 1)
        latest()?.onChosen?.(chosenLines(state))
      }),
    ],
    mark: (view: EditorView, at: CodeLines['marks']) =>
      view.dispatch({ effects: marks.reconfigure(marked(at)) }),
    lock: (view: EditorView, readOnly: boolean) =>
      view.dispatch({ effects: locked.reconfigure(lock(readOnly)) }),
  }
}

export function showLine(view: EditorView, { line, column = 1, length = 0, quiet }: Place) {
  const { doc } = view.state
  if (line === null) return view.focus()
  const { from, to } = doc.line(Math.min(Math.max(1, line), doc.lines))
  const anchor = Math.min(from + Math.max(1, column) - 1, to)
  view.dispatch({
    selection: { anchor, head: Math.min(anchor + length, to) },
    effects: EditorView.scrollIntoView(anchor, { y: 'center' }),
  })
  if (!quiet) view.focus()
}

/** Only what is different between the two, so that the cursor and the page stay where they are. */
export function smallestChange(now: string, next: string) {
  const most = Math.min(now.length, next.length)
  let start = 0
  while (start < most && now[start] === next[start]) start++
  let end = 0
  while (end < most - start && now[now.length - 1 - end] === next[next.length - 1 - end]) end++
  return { from: start, to: now.length - end, insert: next.slice(start, next.length - end) }
}

/** The new text appears; the line the cursor is on by its number, and the scrolled place, stay. */
export function followText(view: EditorView, next: string) {
  const { doc, selection } = view.state
  const changes = smallestChange(doc.toString(), next)
  const { head } = selection.main
  const inside = head > changes.from && head < changes.to
  const { scrollTop, scrollLeft } = view.scrollDOM
  const line = doc.lineAt(head)
  // One step of its own to undo: not joined to what was typed just before.
  view.dispatch({ changes, annotations: [isolateHistory.of('full'), fromOutside.of(true)] })
  if (inside) {
    const now = view.state.doc
    const same = now.line(Math.min(line.number, now.lines))
    view.dispatch({ selection: { anchor: Math.min(same.from + head - line.from, same.to) } })
  }
  view.scrollDOM.scrollTop = scrollTop
  view.scrollDOM.scrollLeft = scrollLeft
}
