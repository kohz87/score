import type { DrawnKind } from './board-geometry.ts'

// The keys of the canvas (RT.U2-5): a key and what is going on give an act. Pure. The canvas asks only while it has the focus
// itself, so no key works on another page, in a dialog or in a field.

export interface KeyState {
  /** A text is being typed. */
  editing: boolean
  /** A menu or a dialog is open. */
  dialog: boolean
  /** Which end of a new connection is waited for. */
  connecting: 'first' | 'second' | null
  chosen: 'item' | 'several' | 'link' | null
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
  /** By the right side, or by the lower one. */
  | { does: 'size'; side: 'e' | 's'; by: number }
  | { does: 'edit' | 'pick' | 'connect' | 'leave connect' | 'let go' | 'delete' | 'menu' | 'undo' }
  | { does: 'keep' | 'choose all' | 'add images' | 'duplicate' }
  /** The browser does these itself: its own events follow the key, and only they may use the clipboard. */
  | { does: 'copy' | 'cut' | 'paste' }
  | { does: 'add'; kind: DrawnKind }
  | { does: 'zoom'; to: 'in' | 'out' | 'whole' }
  | { does: 'help' }

/** One line of the list a person can open, and what the keyboard goes by: a key that isn't here does nothing. */
export interface KeyRow {
  /** As a key press names them, letters small. */
  keys: readonly string[]
  /** Other keys that do the same, with Shift or without; the list leaves them out. */
  also?: readonly string[]
  /** With Shift, or without; undefined: either. */
  shift?: boolean
  control?: true
  /** It goes on while the key is held down. */
  held?: true
  words: string
  /** Null: here and now the key does nothing. */
  act(state: KeyState, key: string): KeyAct | null
}

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
}
const reach =
  (by: 1 | -1): KeyRow['act'] =>
  ({ empty, leaving }) =>
    empty || leaving ? null : { does: 'reach', by }
const isCard = ({ chosen }: KeyState) => chosen === 'item'
const size =
  (side: 'e' | 's', by: number): KeyRow['act'] =>
  (now) =>
    isCard(now) && !now.connecting ? { does: 'size', side, by } : null
/** For one card or several, while no connection is being made. */
const cards =
  (does: 'keep' | 'copy' | 'cut' | 'duplicate'): KeyRow['act'] =>
  (now) =>
    (isCard(now) || now.chosen === 'several') && !now.connecting ? { does } : null
const move =
  (step: number): KeyRow['act'] =>
  (now, key) => {
    const [x, y] = ARROWS[key]!
    const moves = isCard(now) || now.chosen === 'several'
    return moves && !now.connecting ? { does: 'move', x: x * step, y: y * step } : null
  }
const add =
  (kind: DrawnKind): KeyRow['act'] =>
  ({ connecting }) =>
    connecting ? null : { does: 'add', kind }
const zoom = (to: 'in' | 'out' | 'whole') => (): KeyAct => ({ does: 'zoom', to })

export const KEYS: readonly KeyRow[] = [
  { keys: ['Tab'], shift: false, held: true, words: 'Next card or connection', act: reach(1) },
  { keys: ['Tab'], shift: true, held: true, words: 'Previous one', act: reach(-1) },
  { keys: [' '], words: 'Choose another one too', act: cards('keep') },
  {
    keys: ['a'],
    ...{ shift: false, control: true },
    words: 'Choose all cards',
    act: ({ empty, connecting }) => (empty || connecting ? null : { does: 'choose all' }),
  },
  {
    keys: Object.keys(ARROWS),
    shift: false,
    held: true,
    words: 'Move what is chosen',
    act: move(10),
  },
  { keys: Object.keys(ARROWS), shift: true, held: true, words: 'Move it a little', act: move(1) },
  { keys: ['.'], also: ['>'], held: true, words: 'Make a card wider', act: size('e', 20) },
  { keys: [','], also: ['<'], held: true, words: 'Make it narrower', act: size('e', -20) },
  { keys: ['t'], shift: false, held: true, words: 'Make it higher', act: size('s', 20) },
  { keys: ['t'], shift: true, held: true, words: 'Make it lower', act: size('s', -20) },
  {
    keys: ['Enter'],
    words: 'Edit, or pick to connect',
    act: (now) => (isCard(now) ? { does: now.connecting ? 'pick' : 'edit' } : null),
  },
  {
    keys: ['Delete'],
    also: ['Backspace'],
    words: 'Delete what is chosen',
    act: ({ chosen, connecting }) => (chosen && !connecting ? { does: 'delete' } : null),
  },
  {
    keys: ['F10'],
    shift: true,
    also: ['ContextMenu'],
    words: 'Menu of the card',
    act: (now) => (isCard(now) && !now.connecting ? { does: 'menu' } : null),
  },
  {
    keys: ['Escape'],
    words: 'Let go, then Tab leaves',
    act: ({ connecting }) => ({ does: connecting ? 'leave connect' : 'let go' }),
  },
  { keys: ['s'], words: 'New sticky', act: add('sticky') },
  { keys: ['b'], words: 'New box', act: add('box') },
  { keys: ['f'], words: 'New frame', act: add('frame') },
  {
    keys: ['i'],
    words: 'Add images',
    act: ({ connecting }) => (connecting ? null : { does: 'add images' }),
  },
  {
    keys: ['c'],
    words: 'Connect two cards',
    act: ({ connecting }) => ({ does: connecting ? 'leave connect' : 'connect' }),
  },
  { keys: ['c'], ...{ shift: false, control: true }, words: 'Copy', act: cards('copy') },
  { keys: ['x'], ...{ shift: false, control: true }, words: 'Cut', act: cards('cut') },
  {
    keys: ['v'],
    ...{ shift: false, control: true },
    words: 'Paste',
    act: ({ connecting }) => (connecting ? null : { does: 'paste' }),
  },
  { keys: ['d'], ...{ shift: false, control: true }, words: 'Duplicate', act: cards('duplicate') },
  {
    keys: ['z'],
    ...{ shift: false, control: true, held: true },
    words: 'Undo',
    act: ({ connecting }) => (connecting ? null : { does: 'undo' }),
  },
  { keys: ['+'], also: ['='], held: true, words: 'Zoom in', act: zoom('in') },
  { keys: ['-'], also: ['−'], held: true, words: 'Zoom out', act: zoom('out') },
  { keys: ['0'], held: true, words: 'Zoom to 100%', act: zoom('whole') },
  { keys: ['?'], words: 'This list', act: () => ({ does: 'help' }) },
]

const CAPS: Record<string, string> = {
  ...{ ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' },
  ...{ Escape: 'Esc', '-': '−', ' ': 'Space' },
}
/** What stands on the keys of a row, those that are pressed together one by one. */
export const capsOf = ({ keys, shift, control }: KeyRow): string[] => [
  ...(control ? ['Ctrl'] : []),
  ...(shift ? ['Shift'] : []),
  keys.map((key) => CAPS[key] ?? (key.length === 1 ? key.toUpperCase() : key)).join(' '),
]

/** Null: the key is the browser's. */
export function keyAct(press: KeyPress, state: KeyState): KeyAct | null {
  if (state.editing || state.dialog || press.alt) return null
  // With Caps Lock the letters are the same keys.
  const key = press.key.length === 1 ? press.key.toLowerCase() : press.key
  for (const { keys, also, shift, control = false, held, act } of KEYS) {
    if (press.control !== control || (press.again && !held)) continue
    const its = keys.includes(key) && (shift === undefined || shift === press.shift)
    const does = its || also?.includes(key) ? act(state, key) : null
    if (does) return does
  }
  return null
}
