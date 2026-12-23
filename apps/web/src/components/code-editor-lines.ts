import { Compartment, EditorState, type Extension } from '@codemirror/state'
import { EditorView, gutter, GutterMarker, lineNumbers } from '@codemirror/view'

// What Code (RT.U4-7) adds to the shared editor: numbers and marks beside the lines, long lines that don't wrap, and a text
// that changes under the reader without moving the page. Editors that don't ask for it have none of it.

export interface CodeLines {
  /** Marked lines, from 1, with what the mark means. */
  marks: ReadonlyMap<number, string>
  /** A number or a mark was pressed. */
  onLine: (line: number) => void
  /** The line the cursor is on. */
  onCursor: (line: number) => void
  readOnly: boolean
  /** Shows this line; a new object shows it again. */
  goTo?: { line: number } | null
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
        if (selectionSet || docChanged)
          latest()?.onCursor(state.doc.lineAt(state.selection.main.head).number)
      }),
    ],
    mark: (view: EditorView, at: CodeLines['marks']) =>
      view.dispatch({ effects: marks.reconfigure(marked(at)) }),
    lock: (view: EditorView, readOnly: boolean) =>
      view.dispatch({ effects: locked.reconfigure(lock(readOnly)) }),
  }
}

export function showLine(view: EditorView, line: number) {
  const { from } = view.state.doc.line(Math.min(Math.max(1, line), view.state.doc.lines))
  view.dispatch({
    selection: { anchor: from },
    effects: EditorView.scrollIntoView(from, { y: 'center' }),
  })
  view.focus()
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
  view.dispatch({ changes })
  if (inside) {
    const now = view.state.doc
    const same = now.line(Math.min(line.number, now.lines))
    view.dispatch({ selection: { anchor: Math.min(same.from + head - line.from, same.to) } })
  }
  view.scrollDOM.scrollTop = scrollTop
  view.scrollDOM.scrollLeft = scrollLeft
}
