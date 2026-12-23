import { WidgetType, type EditorView } from '@codemirror/view'

/** A task's `[ ]` as a checkbox. */
export class CheckboxWidget extends WidgetType {
  constructor(
    private readonly checked: boolean,
    private readonly label: string,
  ) {
    super()
  }
  override eq(other: CheckboxWidget) {
    return other.checked === this.checked && other.label === this.label
  }
  override toDOM(view: EditorView) {
    const box = document.createElement('button')
    box.type = 'button'
    box.className = 'cm-lp-check'
    box.setAttribute('role', 'checkbox')
    box.setAttribute('aria-checked', String(this.checked))
    box.setAttribute('aria-label', this.label)
    if (this.checked) box.textContent = '✓'
    // A saved version and the formatted view show the state; only the editor changes it.
    if (view.state.readOnly) {
      box.disabled = true
      return box
    }
    // Keep the caret where it is: the click is a command, not a cursor move.
    box.addEventListener('mousedown', (event) => event.preventDefault())
    box.addEventListener('click', (event) => {
      event.preventDefault()
      toggleTask(view, view.posAtDOM(box))
    })
    return box
  }
  override ignoreEvent() {
    return true
  }
}

/** Flips `[ ]` / `[x]` at `pos`; the only change is the one character between the brackets. */
export function toggleTask(view: EditorView, pos: number): boolean {
  const marker = view.state.doc.sliceString(pos, pos + 3)
  if (!/^\[[ xX]\]$/.test(marker)) return false
  view.dispatch({ changes: { from: pos + 1, to: pos + 2, insert: marker[1] === ' ' ? 'x' : ' ' } })
  return true
}
