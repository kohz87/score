import fc from 'fast-check'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { NO_LIST } from '../bold-shell-model.ts'
import {
  clampPanel,
  endsFull,
  isViewerWork,
  panelFits,
  panelKey,
  panelMax,
  PANEL_BESIDE,
  PANEL_DEFAULT,
  PANEL_MIN,
  readPanelWidth,
  ROOM_MIN,
  RESIZER,
  savePanelWidth,
} from './panel-model.ts'

const RUNS = { numRuns: 200 }

// Main areas wide enough for the rules to hold: no list, or the list beside it.
const wideEnough = fc.oneof(
  fc.record({ main: fc.integer({ min: 946, max: 3000 }), list: fc.constant(0) }),
  fc.record({ main: fc.integer({ min: 1182, max: 3000 }), list: fc.constant(236) }),
  fc.record({ main: fc.integer({ min: 1226, max: 3000 }), list: fc.constant(280) }),
)

const anyWidth = fc.oneof(fc.integer({ min: -2000, max: 4000 }), fc.double())

const CHAT_KEYS = ['room', 'with', 'chat', 'job', 'message', 'ref'] as const
const OTHER_KEYS = ['zoom', 'tab', 'jobs', 'open', 'q'] as const
const VALUES = [
  '',
  'a',
  'b',
  'code',
  'graph',
  'results',
  'workbench',
  'screen',
  'draft',
  'file',
  'jobs',
] as const

const pairs = fc.array(
  fc.tuple(
    fc.constantFrom(...CHAT_KEYS, ...OTHER_KEYS, 'work', 'file'),
    fc.constantFrom(...VALUES),
  ),
  {
    maxLength: 5,
  },
)

type Params = [string, string][]

function address(pathname: string, params: Params) {
  return { pathname, search: new URLSearchParams(params).toString() }
}

function withParam(params: Params, key: string, value: string): Params {
  const copy = new URLSearchParams(params)
  copy.set(key, value)
  return [...copy.entries()]
}

afterEach(() => {
  localStorage.clear()
})

beforeEach(() => {
  localStorage.clear()
})

test('panelMax: what the list and a 560px chat column leave, in plain numbers', () => {
  expect(ROOM_MIN).toBe(560)
  expect(panelMax(1440, 236)).toBe(638)
  expect(panelMax(1440, 0)).toBe(874)
  // A small main area still allows the minimum width.
  expect(panelMax(400, 236)).toBe(PANEL_MIN)
})

test('clampPanel: a non-finite width gives the default, then the limits apply', () => {
  expect(clampPanel(Number.NaN, 1440, 236)).toBe(PANEL_DEFAULT)
  expect(clampPanel(Number.POSITIVE_INFINITY, 1440, 236)).toBe(PANEL_DEFAULT)
  expect(clampPanel(10, 1440, 236)).toBe(PANEL_MIN)
  expect(clampPanel(460.4, 1440, 236)).toBe(460)
})

test('property: clampPanel stays within the minimum and the maximum and leaves the room its minimum', () => {
  fc.assert(
    fc.property(wideEnough, anyWidth, ({ main, list }, width) => {
      const clamped = clampPanel(width, main, list)
      expect(clamped).toBeGreaterThanOrEqual(PANEL_MIN)
      expect(clamped).toBeLessThanOrEqual(panelMax(main, list))
      expect(main - list - RESIZER - clamped).toBeGreaterThanOrEqual(ROOM_MIN)
    }),
    RUNS,
  )
})

test('property: the panel fits exactly when one with whole tabs leaves the room its minimum', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 3000 }),
      fc.integer({ min: 0, max: 400 }),
      anyWidth,
      (main, list, width) => {
        const fits = panelFits(main, list)
        expect(fits).toBe(main - list - RESIZER - PANEL_BESIDE >= ROOM_MIN)
        // Beside the chat is drawn only when it fits: then no width can push the column under its minimum.
        if (fits)
          expect(main - list - RESIZER - clampPanel(width, main, list)).toBeGreaterThanOrEqual(
            ROOM_MIN,
          )
      },
    ),
    RUNS,
  )
})

/** The sizes of space.css at a window width: what stands beside the chat column in the real shell. */
function shellSizes(window: number) {
  const css = readFileSync(path.join(import.meta.dirname, '../space.css'), 'utf8')
  const sizes: Record<string, string> = {}
  for (const [, query, body] of css.matchAll(
    /(?:@media \(max-width: (\d+)px\) \{\s*)?\[data-ui='bold'\] \{([^}]*)\}/g,
  ))
    if (!query || window <= Number(query))
      for (const [, name, value] of body!.matchAll(/(--[\w-]+):\s*([^;]+);/g)) sizes[name!] = value!
  const px = (name: string): number => {
    const value = sizes[name]!
    const other = /^var\((--[\w-]+)\)$/.exec(value)?.[1]
    return other ? px(other) : parseFloat(value)
  }
  const list = window <= Number(/\d+/.exec(NO_LIST)![0]) ? 0 : px('--list-w')
  return { main: window - px('--rail-w') - 2 * px('--col-x'), list }
}

test('every window from 901 to 2560px: the chat column is at least 560px, or the panel is over it', () => {
  const beside: number[] = []
  for (let window = 901; window <= 2560; window++) {
    const { main, list } = shellSizes(window)
    if (!panelFits(main, list)) continue
    beside.push(window)
    for (const width of [0, PANEL_MIN, PANEL_DEFAULT, 5000, Number.NaN])
      expect(
        main - list - RESIZER - clampPanel(width, main, list),
        `${window}px, panel ${width}`,
      ).toBeGreaterThanOrEqual(560)
    expect(panelMax(main, list)).toBeGreaterThanOrEqual(PANEL_BESIDE)
  }
  // Beside the chat from 1070 to 1180px (no chat list there) and from 1382px; over it everywhere else.
  const edges = beside.filter((at) => !beside.includes(at - 1) || !beside.includes(at + 1))
  expect(edges).toEqual([1070, 1180, 1382, 2560])
})

test('property: panelKey results are always within the limits, and other keys do nothing', () => {
  const keys = fc.constantFrom(
    'ArrowLeft',
    'ArrowRight',
    'Home',
    'End',
    'Enter',
    'a',
    'Tab',
    'Escape',
  )
  fc.assert(
    fc.property(wideEnough, anyWidth, keys, fc.boolean(), ({ main, list }, width, key, shift) => {
      const next = panelKey(key, shift, width, main, list)
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter'].includes(key)) {
        expect(next).toBeNull()
        return
      }
      expect(next).not.toBeNull()
      expect(next as number).toBeGreaterThanOrEqual(PANEL_MIN)
      expect(next as number).toBeLessThanOrEqual(panelMax(main, list))
    }),
    RUNS,
  )
})

test('panelKey: arrows move by 16px (64px with Shift), Home and End go to the ends, Enter gives the default', () => {
  expect(panelKey('ArrowLeft', false, 460, 1440, 236)).toBe(476)
  expect(panelKey('ArrowRight', false, 460, 1440, 236)).toBe(444)
  expect(panelKey('ArrowLeft', true, 460, 1440, 236)).toBe(524)
  expect(panelKey('ArrowRight', true, 460, 1440, 236)).toBe(396)
  expect(panelKey('Home', false, 460, 1440, 236)).toBe(PANEL_MIN)
  expect(panelKey('End', false, 460, 1440, 236)).toBe(638)
  expect(panelKey('Enter', false, 700, 1440, 236)).toBe(PANEL_DEFAULT)
  expect(panelKey('Tab', false, 460, 1440, 236)).toBeNull()
})

test('endsFull: the same address never ends full screen', () => {
  fc.assert(
    fc.property(fc.constantFrom('/b', '/b/tasks', '/b/chats'), pairs, (pathname, params) => {
      const a = address(pathname, params)
      expect(endsFull(a, { ...a })).toBe(false)
    }),
    RUNS,
  )
})

test('endsFull: the same address asked for again, and a bare one newly gone to, end it', () => {
  fc.assert(
    fc.property(pairs, fc.boolean(), (params, pushed) => {
      const a = address('/b', params)
      // On an open file's address it is that file's row pressed again: the panel shows it where it is.
      const file = isViewerWork(new URLSearchParams(params).get('work'))
      expect(endsFull({ ...a, key: 'k1' }, { ...a, key: 'k2' }, pushed)).toBe(!file)
      expect(endsFull({ ...a, key: 'k1' }, { ...a, key: 'k1' }, pushed)).toBe(false)
      if (a.search) expect(endsFull(a, address('/b', []), true)).toBe(true)
    }),
    RUNS,
  )
  // An edit of the address in place (a link's `?jobs=1` taken off once read) is no such request.
  expect(endsFull(address('/b', [['jobs', '1']]), address('/b', []))).toBe(false)
})

test('endsFull: a change of path or of a chat parameter always ends it', () => {
  fc.assert(
    fc.property(
      fc.constantFrom('/b', '/b/tasks'),
      pairs,
      fc.constantFrom(...CHAT_KEYS),
      (pathname, params, key) => {
        const from = address(pathname, params)
        expect(endsFull(from, address('/b/elsewhere', params))).toBe(true)
        const current = new URLSearchParams(params).get(key) ?? ''
        // A file's row names the job the panel already shows, where the address named none (the next test).
        if (
          key === 'job' &&
          current === '' &&
          isViewerWork(new URLSearchParams(params).get('work'))
        )
          return
        const next = current === 'z' ? 'y' : 'z'
        expect(endsFull(from, address(pathname, withParam(params, key, next)))).toBe(true)
      },
    ),
    RUNS,
  )
})

test('endsFull: opening or closing a file, or any other view of the panel, never ends it', () => {
  const works = fc.constantFrom('', 'workbench', 'code', 'screen', 'draft', 'graph', 'results')
  const files = fc.constantFrom('', 'doc-1', 'doc-2')
  const clean = pairs.map((params) =>
    params.filter(([key]) => key !== 'work' && key !== 'file' && key !== 'job'),
  )
  fc.assert(
    fc.property(
      clean,
      fc.tuple(works, files),
      fc.tuple(works, files),
      fc.constantFrom(...OTHER_KEYS),
      (params, [workA, fileA], [workB, fileB], other) => {
        const view = (work: string, file: string): Params => [
          ...params,
          ['work', work],
          ['file', file],
        ]
        const from = address('/b', view(workA, fileA))
        expect(endsFull(from, address('/b', view(workB, fileB)))).toBe(false)
        expect(endsFull(from, address('/b', [...view(workA, fileA), [other, 'z']]))).toBe(false)
      },
    ),
    RUNS,
  )
})

test('endsFull: a file opened from an address that names no job stays full; a file of another job does not', () => {
  const file: Params = [
    ['work', 'draft'],
    ['file', 'doc-1'],
  ]
  const [none, one, two] = ['', 'a', 'b'].map((job) =>
    address('/b', job ? [['job', job], ...file] : []),
  )
  expect(endsFull(none!, one!)).toBe(false)
  expect(endsFull(one!, two!)).toBe(true)
})

test('endsFull: an absent parameter and an empty one are the same', () => {
  expect(endsFull(address('/b', []), address('/b', [['room', '']]))).toBe(false)
  expect(endsFull(address('/b', [['chat', '']]), address('/b', []))).toBe(false)
})

test('readPanelWidth: the default when nothing is stored or the stored text is not a plain number', () => {
  expect(readPanelWidth()).toBe(PANEL_DEFAULT)
  localStorage.setItem('score.panel.width', '')
  expect(readPanelWidth()).toBe(PANEL_DEFAULT)
  localStorage.setItem('score.panel.width', 'Infinity')
  expect(readPanelWidth()).toBe(PANEL_DEFAULT)
  localStorage.setItem('score.panel.width', '-12')
  expect(readPanelWidth()).toBe(PANEL_DEFAULT)
})

test('property: a saved width reads back as the rounded number', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 5000 }),
      fc.double({ min: 0, max: 5000, noNaN: true }),
      (whole, fraction) => {
        savePanelWidth(whole)
        expect(readPanelWidth()).toBe(whole)
        savePanelWidth(fraction)
        expect(readPanelWidth()).toBe(Math.round(fraction))
      },
    ),
    RUNS,
  )
})

test('storage that throws is ignored: the default is read and the save does nothing', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const broken = {
    getItem: () => {
      throw new Error('denied')
    },
    setItem: () => {
      throw new Error('full')
    },
  }
  Object.defineProperty(globalThis, 'localStorage', { value: broken, configurable: true })
  try {
    expect(readPanelWidth()).toBe(PANEL_DEFAULT)
    expect(() => savePanelWidth(500)).not.toThrow()
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
  }
})
