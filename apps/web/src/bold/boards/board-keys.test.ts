import { expect, test } from 'vitest'
import { capsOf, KEYS, keyAct, type KeyAct, type KeyPress, type KeyState } from './board-keys.ts'

// U2-5a: every key in every state, and a key for everything the mouse does.

const press = (key: string, over: Partial<KeyPress> = {}): KeyPress => ({
  ...{ key, shift: false, control: false, alt: false, again: false, ...over },
})
const state = (over: Partial<KeyState> = {}): KeyState => ({
  ...{ editing: false, dialog: false, connecting: null, chosen: null, empty: false },
  ...{ leaving: false, ...over },
})
const yesNo = [false, true]
const STATES: KeyState[] = yesNo.flatMap((editing) =>
  yesNo.flatMap((dialog) =>
    ([null, 'first', 'second'] as const).flatMap((connecting) =>
      ([null, 'item', 'image', 'several', 'link'] as const).flatMap((chosen) =>
        yesNo.flatMap((empty) =>
          yesNo.map((leaving) => ({ editing, dialog, connecting, chosen, empty, leaving })),
        ),
      ),
    ),
  ),
)
const ALONE = [
  's',
  'b',
  'f',
  'c',
  'Enter',
  'Escape',
  'Delete',
  'Backspace',
  'ContextMenu',
  'F10',
  '?',
  ' ',
  'i',
  'v',
  'd',
  'a',
  'x',
]
const HELD = [
  'Tab',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  '+',
  '=',
  '-',
  '−',
  '0',
  '.',
  '>',
  ',',
  '<',
]
const OTHERS = ['z', '1', 'Home', 'PageDown', 'F5', 'Shift', 'Dead', 'Unidentified']

/** The table of the brief once more, in words of its own: what each key means where it means something. */
function wanted({ key, shift, again }: KeyPress, now: KeyState): KeyAct | null {
  const { connecting, chosen } = now
  const free = connecting === null
  const once = <T>(act: T) => (again ? null : act)
  const step = shift ? 1 : 10
  const card = free && (chosen === 'item' || chosen === 'image')
  const moves = card || (free && chosen === 'several')
  const image = free && chosen === 'image'
  const larger = image ? ({ does: 'size', by: 20 } as const) : null
  const smaller = image ? ({ does: 'size', by: -20 } as const) : null
  const table: Record<string, () => KeyAct | null> = {
    Tab: () => (now.empty || now.leaving ? null : { does: 'reach', by: shift ? -1 : 1 }),
    ArrowLeft: () => (moves ? { does: 'move', x: -step, y: 0 } : null),
    ArrowRight: () => (moves ? { does: 'move', x: step, y: 0 } : null),
    ArrowUp: () => (moves ? { does: 'move', x: 0, y: -step } : null),
    ArrowDown: () => (moves ? { does: 'move', x: 0, y: step } : null),
    Enter: () =>
      once(
        chosen === 'item' || chosen === 'image'
          ? { does: free ? ('edit' as const) : ('pick' as const) }
          : null,
      ),
    Escape: () => once({ does: free ? ('let go' as const) : ('leave connect' as const) }),
    Delete: () => once(free && chosen ? { does: 'delete' } : null),
    Backspace: () => once(free && chosen ? { does: 'delete' } : null),
    c: () => once({ does: free ? ('connect' as const) : ('leave connect' as const) }),
    s: () => once(free ? { does: 'add', kind: 'sticky' } : null),
    b: () => once(free ? { does: 'add', kind: 'box' } : null),
    f: () => once(free ? { does: 'add', kind: 'frame' } : null),
    i: () => once(free ? { does: 'add images' } : null),
    ' ': () => once(card || (free && chosen === 'several') ? { does: 'keep' } : null),
    '.': () => larger,
    '>': () => larger,
    ',': () => smaller,
    '<': () => smaller,
    '+': () => ({ does: 'zoom', to: 'in' }),
    '=': () => ({ does: 'zoom', to: 'in' }),
    '-': () => ({ does: 'zoom', to: 'out' }),
    '−': () => ({ does: 'zoom', to: 'out' }),
    '0': () => ({ does: 'zoom', to: 'whole' }),
    ContextMenu: () => once(card ? { does: 'menu' } : null),
    F10: () => once(card && shift ? { does: 'menu' } : null),
    '?': () => once({ does: 'help' }),
  }
  return table[key]?.() ?? null
}

/** With Control: of the clipboard's keys only Duplicate is Score's own; the others are done by the browser's events. */
function wantedWithControl({ key, shift, again }: KeyPress, now: KeyState): KeyAct | null {
  const { connecting, chosen, empty } = now
  if (shift || connecting) return null
  if (key === 'z') return { does: 'undo' }
  if (again) return null
  const cards = chosen === 'item' || chosen === 'image' || chosen === 'several'
  if (key === 'c') return cards ? { does: 'copy' } : null
  if (key === 'x') return cards ? { does: 'cut' } : null
  if (key === 'd') return cards ? { does: 'duplicate' } : null
  if (key === 'v') return { does: 'paste' }
  return key === 'a' && !empty ? { does: 'choose all' } : null
}

test('every key in every state does what the table says, and nothing while a text is typed or a dialog is open', () => {
  let count = 0
  for (const now of STATES)
    for (const key of [...ALONE, ...HELD, ...OTHERS])
      for (const shift of yesNo)
        for (const again of yesNo)
          for (const [control, alt] of [
            [false, false],
            [true, false],
            [false, true],
            [true, true],
          ] as const) {
            count += 1
            const pressed = press(key, { shift, again, control, alt })
            const said = JSON.stringify([pressed, now])
            const act = keyAct(pressed, now)
            if (now.editing || now.dialog || alt) expect(act, said).toBeNull()
            else if (control) expect(act, said).toEqual(wantedWithControl(pressed, now))
            else expect(act, said).toEqual(wanted(pressed, now))
          }
  expect(count).toBe(STATES.length * (ALONE.length + HELD.length + OTHERS.length) * 16)
})

test('Caps Lock changes no key', () => {
  for (const key of ['s', 'b', 'f', 'c'])
    expect(keyAct(press(key.toUpperCase()), state())).toEqual(keyAct(press(key), state()))
  expect(keyAct(press('Z', { control: true }), state())).toEqual({ does: 'undo' })
})

test('everything the mouse does on a board has a key', () => {
  const item = state({ chosen: 'item' })
  const mouse: Record<string, [KeyPress, KeyState, KeyAct['does']]> = {
    'click a card or a connection': [press('Tab'), state(), 'reach'],
    'click beside them': [press('Escape'), item, 'let go'],
    'drag a card': [press('ArrowRight'), item, 'move'],
    'drag several cards': [press('ArrowRight'), state({ chosen: 'several' }), 'move'],
    'draw a frame around cards with Shift': [press(' '), item, 'keep'],
    'choose "Choose several" in the menu': [press(' '), item, 'keep'],
    'double-click a card': [press('Enter'), item, 'edit'],
    'right-click a card, for its menu with the two layers': [press('ContextMenu'), item, 'menu'],
    'press Connect': [press('c'), state(), 'connect'],
    'click the first card': [
      ...([press('Enter'), state({ connecting: 'first', chosen: 'item' }), 'pick'] as const),
    ],
    'click the target': [
      ...([press('Enter'), state({ connecting: 'second', chosen: 'item' }), 'pick'] as const),
    ],
    'press Connect again': [press('Escape'), state({ connecting: 'first' }), 'leave connect'],
    'press Delete with a card': [press('Delete'), item, 'delete'],
    'press Delete with a connection': [press('Delete'), state({ chosen: 'link' }), 'delete'],
    'press + Sticky': [press('s'), state(), 'add'],
    'press + Box': [press('b'), state(), 'add'],
    'press + Frame': [press('f'), state(), 'add'],
    'press + Image, or drop files': [press('i'), state(), 'add images'],
    'pull the corner of an image': [press('.'), state({ chosen: 'image' }), 'size'],
    'click another card with Shift': [press(' '), item, 'keep'],
    'choose Copy in the menu': [press('c', { control: true }), item, 'copy'],
    'choose Paste in the menu': [press('v', { control: true }), item, 'paste'],
    'choose Duplicate in the menu': [press('d', { control: true }), item, 'duplicate'],
    'press Undo': [press('z', { control: true }), state(), 'undo'],
    'press − ': [press('-'), state(), 'zoom'],
    'press +': [press('+', { shift: true }), state(), 'zoom'],
    'press Keys': [press('?', { shift: true }), state(), 'help'],
  }
  for (const [act, [key, now, does]] of Object.entries(mouse))
    expect(keyAct(key, now)?.does, act).toBe(does)
})

// U2-7a: the list a person reads and the keys that work are the same.

/** What stands on a key, read back by somebody who only sees the list. */
const NAMED: Record<string, string> = {
  ...{ '←': 'ArrowLeft', '→': 'ArrowRight', '↑': 'ArrowUp', '↓': 'ArrowDown' },
  ...{ Esc: 'Escape', '−': '-', Space: ' ' },
}
const readBack = (caps: readonly string[]): KeyPress[] => {
  const [shift, control] = [caps.includes('Shift'), caps.includes('Ctrl')]
  return caps
    .filter((cap) => cap !== 'Shift' && cap !== 'Ctrl')
    .flatMap((cap) => cap.split(' '))
    .map((cap) => press(NAMED[cap] ?? cap, { shift, control }))
}
const actsOf = (one: KeyPress) =>
  STATES.map((now) => JSON.stringify(keyAct(one, now))).filter((act) => act !== 'null')

test('every key of the list does something, and nothing two rows say is the same', () => {
  for (const row of KEYS)
    for (const one of readBack(capsOf(row)))
      expect(new Set(actsOf(one)).size, `${row.words}: ${one.key}`).toBeGreaterThan(0)
  expect(new Set(KEYS.map(({ words }) => words)).size).toBe(KEYS.length)
  const said = KEYS.map((row) => capsOf(row).join(' '))
  expect(new Set(said).size).toBe(said.length)
})

test('every act a key does is done by a key of the list too', () => {
  const listed = new Set(KEYS.flatMap((row) => readBack(capsOf(row)).flatMap(actsOf)))
  for (const key of [...ALONE, ...HELD, ...OTHERS])
    for (const shift of yesNo)
      for (const control of yesNo)
        for (const act of actsOf(press(key, { shift, control })))
          expect(listed.has(act), `${key} ${act}`).toBe(true)
})
