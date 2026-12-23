import type { BoardItemKind } from '@score/contract'

// The keys of the canvas (RT.U2-5): a key and what is going on give an act. Pure. The canvas asks only while it has the focus
// itself, so no key works on another page, in a dialog or in a field.

export interface KeyState {
  /** A text is being typed. */
  editing: boolean
  /** A menu or a dialog is open. */
  dialog: boolean
  /** Which end of a new connection is waited for. */
  connecting: 'first' | 'second' | null
  chosen: 'item' | 'link' | null
  /** Nothing is on the board. */
  empty: boolean
  /** Escape was pressed last, so Tab goes on to the next part of the page. */
  leaving: boolean
}
export interface KeyPress {
  key: string
  shift: boolean
  /** Control, or Command on a Mac. */
  control: boolean
  alt: boolean
  /** It is held down. */
  again: boolean
}
export type KeyAct =
  | { does: 'reach'; by: 1 | -1 }
  | { does: 'move'; x: number; y: number }
  | { does: 'edit' | 'pick' | 'connect' | 'leave connect' | 'let go' | 'delete' | 'menu' | 'undo' }
  | { does: 'add'; kind: BoardItemKind }
  | { does: 'zoom'; to: 'in' | 'out' | 'whole' }

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
}
const NEW: Record<string, BoardItemKind> = { s: 'sticky', b: 'box', f: 'frame' }
const ZOOMS: Record<string, 'in' | 'out' | 'whole'> = {
  ...{ '+': 'in', '=': 'in', '-': 'out', '−': 'out', '0': 'whole' },
}

/** Null: the key is the browser's. */
export function keyAct(press: KeyPress, state: KeyState): KeyAct | null {
  const { shift, control, alt, again } = press
  // With Caps Lock the letters are the same keys.
  const key = press.key.length === 1 ? press.key.toLowerCase() : press.key
  if (state.editing || state.dialog || alt) return null
  if (control) return key === 'z' && !shift && !state.connecting ? { does: 'undo' } : null

  if (key === 'Tab')
    return state.empty || state.leaving ? null : { does: 'reach', by: shift ? -1 : 1 }
  const zoom = ZOOMS[key]
  if (zoom) return { does: 'zoom', to: zoom }
  const arrow = ARROWS[key]
  if (arrow) {
    if (state.chosen !== 'item' || state.connecting) return null
    const by = shift ? 1 : 10
    return { does: 'move', x: arrow[0] * by, y: arrow[1] * by }
  }
  // What a key does once it doesn't do again while it is held down.
  if (again) return null
  if (key === 'Escape') return { does: state.connecting ? 'leave connect' : 'let go' }
  if (key === 'c') return { does: state.connecting ? 'leave connect' : 'connect' }
  if (state.connecting) return key === 'Enter' && state.chosen === 'item' ? { does: 'pick' } : null
  const kind = NEW[key]
  if (kind) return { does: 'add', kind }
  if ((key === 'Delete' || key === 'Backspace') && state.chosen) return { does: 'delete' }
  if (state.chosen !== 'item') return null
  if (key === 'Enter') return { does: 'edit' }
  return key === 'ContextMenu' || (key === 'F10' && shift) ? { does: 'menu' } : null
}
