import { completionStatus, currentCompletions, startCompletion } from '@codemirror/autocomplete'
import { history, undo } from '@codemirror/commands'
import { EditorState } from '@codemirror/state'
import { EditorView, runScopeHandlers } from '@codemirror/view'
import fc from 'fast-check'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { followText } from '../../../components/code-editor-lines.ts'
import { measureNothing } from '../code-test-helpers.tsx'
import { hitWords } from './find-hits.ts'
import { placeFrom } from './GoToLine.tsx'
import { indentOf } from './indent-of.ts'
import { askedFor, rankFiles, stepsBetween } from './rank-files.ts'
import { runPattern } from './run-pattern.ts'
import { createTrials, TRIAL_MS } from './slow-pattern.ts'
import { openFind, sourceExtensions } from './source-editor.ts'
import { codeKey } from './use-code-keys.ts'

beforeAll(measureNothing)
let view: EditorView
afterEach(() => {
  view?.destroy()
  vi.useRealTimers()
})
function open(text: string, readOnly = false) {
  const extensions = [
    ...[history(), sourceExtensions(text, 'a.ts', () => undefined)],
    EditorState.readOnly.of(readOnly),
  ]
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({ doc: text, extensions }),
  })
  return view
}
const press = (key: string, more: KeyboardEventInit = {}) =>
  runScopeHandlers(view, new KeyboardEvent('keydown', { key, ...more }), 'editor')
const within = (label: string) =>
  view.dom.querySelector<HTMLElement>(`.code-find [aria-label="${label}"]`)!
const said = () => view.dom.querySelector('.code-find-state')!.textContent
const byText = (text: string) =>
  [...view.dom.querySelectorAll<HTMLElement>('.code-find button')].find((one) => one.textContent === text)! // prettier-ignore
async function find(text: string) {
  const field = within('Find') as HTMLInputElement
  field.value = text
  field.dispatchEvent(new Event('input'))
  await Promise.resolve()
}

test('find counts the hits, and case, whole words and expressions narrow them', async () => {
  open('Feed feed feeder\nfeed\n')
  openFind(view)
  await find('feed')
  expect(said()).toBe('1 of 4')
  within('Match case').click()
  await Promise.resolve()
  expect(said()).toBe('1 of 3')
  within('Whole word').click()
  await Promise.resolve()
  expect(said()).toBe('1 of 2')
  within('Next hit').click()
  expect(said()).toBe('2 of 2')
  within('Regular expression').click()
  await find('fe(')
  expect(said()).toBe('Not a whole expression')
  await find('nowhere')
  await vi.waitFor(() => expect(said()).toBe('Nothing found'))
})

test('replacing all is one undo, and "$1" is only itself without an expression', async () => {
  const text = 'one two one\none\n'
  open(text)
  openFind(view, true)
  await find('one')
  ;(within('Replace with') as HTMLInputElement).value = '$1\\n'
  byText('Replace all').click()
  expect(view.state.doc.toString()).toBe(text.replaceAll('one', () => '$1\\n'))
  expect(said()).toBe('Replaced 3')
  undo(view)
  expect(view.state.doc.toString()).toBe(text)
})

test('a space that doesn’t break isn’t a space (NEW U4-13f)', async () => {
  open('a b\u00a0c\n')
  openFind(view, true)
  await find(' ')
  expect(said()).toBe('1 of 1')
  byText('Replace all').click()
  expect(view.state.doc.toString()).toBe('ab\u00a0c\n')
})

test('a file that can only be read is searched, not replaced in', () => {
  open('one', true)
  openFind(view, true)
  expect((byText('Replace').parentElement as HTMLElement).hidden).toBe(true)
  expect(press('Tab')).toBe(false)
  expect(view.state.doc.toString()).toBe('one')
})

test('an agent’s change is a step of its own to undo (NEW U4-13e)', () => {
  open('a\n')
  view.dispatch({ changes: { from: 0, insert: 'x' }, userEvent: 'input.type' })
  followText(view, 'x of the agent a\n')
  undo(view)
  expect(view.state.doc.toString()).toBe('xa\n')
})

test('an expression without end is stopped, a later question ends the one before', async () => {
  vi.useFakeTimers()
  const made: { terminate: ReturnType<typeof vi.fn>; onmessage?: () => void }[] = []
  const trials = createTrials(() => {
    const worker = { terminate: vi.fn(), postMessage: vi.fn() }
    made.push(worker)
    return worker as unknown as Worker
  })
  const trial = { text: 'a', pattern: '(a+)+$', ignoreCase: false }
  const slow = trials.isQuick(trial)
  vi.advanceTimersByTime(TRIAL_MS)
  expect(await slow).toBe(false)
  expect(made[0]!.terminate).toHaveBeenCalled()
  const first = trials.isQuick(trial)
  const second = trials.isQuick(trial)
  expect(await first).toBe(false)
  made.at(-1)!.onmessage!()
  expect(await second).toBe(true)
  runPattern({ text: 'aab\nb', pattern: 'a*', ignoreCase: false })
})

test('suggestions are words of the file; Enter stays a new line, Tab takes the first', async () => {
  open('loadFeed\n\n')
  view.dispatch({ selection: { anchor: 9 } })
  view.dispatch({ changes: { from: 9, insert: 'loa' }, selection: { anchor: 12 } })
  startCompletion(view)
  await vi.waitFor(() => expect(completionStatus(view.state)).toBe('active'))
  expect(currentCompletions(view.state).map(({ label }) => label)).toEqual(['loadFeed'])
  await new Promise((resolve) => setTimeout(resolve, 100))
  expect(press('Enter')).toBe(false)
  press('Tab')
  expect(view.state.doc.toString()).toBe('loadFeed\nloadFeed\n')
})

test('the step of the indentation is the file’s own', () => {
  expect(indentOf('')).toBe('  ')
  expect(indentOf('a\n    b\n        c\nd\n    e\n')).toBe('    ')
  expect(indentOf('a {\n\tb\n}\n')).toBe('\t')
  expect(indentOf('/**\n * a\n */\nif\n  b\n')).toBe('  ')
})

test('a place is typed as "12" or "12:5", a file as a name and a line', () => {
  expect(placeFrom(' 12 ')).toEqual({ line: 12 })
  expect(placeFrom('12:5')).toEqual({ line: 12, column: 5 })
  for (const wrong of ['', 'a', '-1', '1:', '12345678901']) expect(placeFrom(wrong)).toBeNull()
  expect(askedFor('feed.ts:12')).toEqual({ words: 'feed.ts', line: 12 })
  expect(askedFor('feed.ts:')).toEqual({ words: 'feed.ts', line: null })
})

test('files: the name before the path, and the nearest first', () => {
  const files = ['z/feed.ts', 'a/b/feed.ts', 'a/b/feeder.ts', 'feed/other.ts', 'a/b/now.ts']
  const { shown, count } = rankFiles(files, 'feed.ts', ['a/b/now.ts'])
  expect(shown.map(({ path }) => path)).toEqual(['a/b/feed.ts', 'z/feed.ts', 'a/b/feeder.ts', 'feed/other.ts']) // prettier-ignore
  expect(count).toBe(4)
  expect(stepsBetween('a/b/c.ts', 'a/d/e.ts')).toBe(2)
})

test('every file that has the typed words in its name is found, whatever is typed (property)', () => {
  const part = fc.string({ unit: fc.constantFrom('a', 'B', '.', '-', 'é'), minLength: 1, maxLength: 5 }) // prettier-ignore
  const path = fc.array(part, { minLength: 1, maxLength: 3 }).map((parts) => parts.join('/'))
  fc.assert(
    fc.property(fc.uniqueArray(path, { maxLength: 12 }), part, (files, typed) => {
      const { shown, count } = rankFiles(files, typed, [])
      expect(count).toBe(shown.length)
      const found = shown.map((one) => one.path)
      expect(new Set(found).size).toBe(found.length)
      for (const one of files)
        if (one.toLowerCase().includes(typed.toLowerCase())) expect(found).toContain(one)
      for (const { path: one, marks } of shown)
        for (const at of marks) expect(typed.toLowerCase()).toContain(one[at]!.toLowerCase())
    }),
  )
})

test('the count: which one the cursor is on, else how many', () => {
  const hits = [0, 5, 9].map((from) => ({ from, to: from + 2 }))
  expect(hitWords(hits, { from: 5, to: 7 })).toBe('2 of 3')
  expect(hitWords(hits, { from: 6, to: 6 })).toBe('3 hits')
  expect(hitWords([], { from: 0, to: 0 })).toBe('Nothing found')
})

test('the keys of Code, on both kinds of keyboard, and no others', () => {
  const key = (init: KeyboardEventInit, mac = false) =>
    codeKey(new KeyboardEvent('keydown', init), mac)
  expect(key({ key: 'p', ctrlKey: true })).toBe('file')
  expect(key({ key: 'p', metaKey: true }, true)).toBe('file')
  // Ctrl+P on a Mac goes a line up.
  expect(key({ key: 'p', ctrlKey: true }, true)).toBeNull()
  expect(key({ key: 'F', ctrlKey: true, shiftKey: true })).toBe('search')
  expect(key({ key: 'h', ctrlKey: true })).toBe('replace')
  expect(key({ key: 'ƒ', code: 'KeyF', metaKey: true, altKey: true }, true)).toBe('replace')
  // Cmd+H hides the window there.
  expect(key({ key: 'h', metaKey: true }, true)).toBeNull()
  expect(key({ key: 'g', ctrlKey: true }, true)).toBe('line')
  for (const other of [
    { key: 'p' },
    { key: 'P', ctrlKey: true, shiftKey: true },
    { key: 's', ctrlKey: true },
  ])
    // prettier-ignore
    expect(key(other)).toBeNull()
})
