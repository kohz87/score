import { EditorState } from '@codemirror/state'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { chosenLines, fromOutside } from '../../../components/code-editor-lines.ts'
import { changedLines, freshLines } from '../editor/fresh-lines.ts'
import { folderKeyOf } from '../tabs-model.ts'
import { createScreen, goesAlong, partsOf, type Shown } from './on-screen.ts'
import { EDITOR_LEAST, HANDLE, mostWide, SIDE_LEAST, sideWide, wantedWidth } from './side-width.ts'

// U4-13: what goes along with a message is what the chips named when Send was pressed, whatever happens after.

const place = fc.record({
  folder: fc.constantFrom(folderKeyOf('project:p1', '/a'), folderKeyOf('agent:builder', '/b')),
  path: fc.constantFrom(null, 'src/a.ts', 'src/b.ts'),
})
const step = fc.oneof(
  fc.record({ what: fc.constant('go' as const), to: place }),
  fc.record({ what: fc.constant('choose' as const), from: fc.integer({ min: 1, max: 9 }) }),
  fc.record({
    what: fc.constantFrom('folder', 'file', 'lines', 'back', 'none', 'send', 'answered'),
  }),
)

test('a message names the folder, the file and the lines that were shown when Send was pressed', () => {
  const met = { lines: 0, moved: 0, kept: 0 }
  fc.assert(
    fc.property(fc.array(step, { minLength: 5, maxLength: 40 }), (steps) => {
      const screen = createScreen()
      let shown: Shown = { folder: folderKeyOf('project:p1', '/a'), name: 'p1', path: 'src/a.ts' }
      /** Where the lines were chosen that are chosen now. */
      let linesOf: Shown | null = null
      const sent: { message: unknown; then: string }[] = []
      const pressed: { chosen: unknown }[] = []
      for (const one of steps) {
        if (one.what === 'go') {
          shown = { ...(one as { to: Omit<Shown, 'name'> }).to, name: 'a name' }
          if (sent.length) met.moved++
        } else if (one.what === 'choose') {
          const { from } = one as { from: number }
          screen.choose(shown, {
            from,
            to: from + 2,
            text: `${shown.folder} ${shown.path} ${from}`,
          })
          linesOf = shown
        } else if (one.what === 'none') screen.choose(shown, null)
        else if (one.what === 'back') screen.putBack()
        else if (one.what === 'send') {
          const chips = partsOf(shown, screen.get())
          const message = screen.goes(shown)
          pressed.push({ chosen: screen.get().chosen })
          if (chips.folder === null) expect(message).toBeNull()
          else {
            const { request, part } = message!
            expect(`${request.folder}\n${request.root}`).toBe(shown.folder)
            expect(request.path).toBe(chips.path)
            expect(part).toMatchObject({ folder: request.folder, path: request.path })
            if (chips.path !== null) expect(request.path).toBe(shown.path)
            expect(request.lines ?? null).toEqual(chips.lines && { ...pick(chips.lines) })
            if (request.lines) {
              met.lines++
              // Lines never go with another file than the one they were chosen in.
              expect(request.lines.text.startsWith(`${shown.folder} ${shown.path} `)).toBe(true)
              expect(linesOf).toMatchObject({ folder: shown.folder, path: shown.path })
            }
          }
          sent.push({ message, then: JSON.stringify(message) })
        } else if (one.what === 'answered') {
          const before = screen.get().chosen
          screen.sent()
          if (before && screen.get().chosen) {
            met.kept++
            expect(before).not.toBe(pressed.at(-1)?.chosen)
          }
        } else screen.takeOff(shown, one.what as 'folder' | 'file' | 'lines')
        // What is taken off isn't sent.
        if (one.what === 'folder') expect(goesAlong(shown, screen.get())).toBeNull()
        if (one.what === 'file') expect(goesAlong(shown, screen.get())!.request.path).toBeNull()
        if (one.what === 'lines') expect(partsOf(shown, screen.get()).lines).toBeNull()
        for (const { message, then } of sent) expect(JSON.stringify(message)).toBe(then)
      }
    }),
    { numRuns: 1500 },
  )
  for (const [what, times] of Object.entries(met)) expect(times, what).toBeGreaterThan(50)
})
const pick = ({ from, to, text }: { from: number; to: number; text: string }) => ({
  from,
  to,
  text,
})

/** Lines; even an empty text has one. */
const text = fc.array(fc.constantFrom('a', 'b', 'c', '', '}'), { minLength: 1, maxLength: 14 })

test('chosen lines are whole lines of the text, by the numbers beside them', () => {
  fc.assert(
    fc.property(text, fc.nat(40), fc.nat(40), (lines, a, b) => {
      const doc = lines.join('\n')
      const at = (n: number) => Math.min(n, doc.length)
      const state = EditorState.create({ doc, selection: { anchor: at(a), head: at(b) } })
      const chosen = chosenLines(state)
      if (at(a) === at(b)) {
        expect(chosen).toBeNull()
        return
      }
      expect(chosen!.from).toBeLessThanOrEqual(chosen!.to)
      expect(chosen!.text).toBe(
        doc
          .split('\n')
          .slice(chosen!.from - 1, chosen!.to)
          .join('\n'),
      )
    }),
    { numRuns: 1000 },
  )
})

test('the marked lines are those that aren’t in the text before; the others are, in their order', () => {
  fc.assert(
    fc.property(text, text, (before, now) => {
      const marked = new Set(changedLines(before, now))
      const same = now.filter((_, line) => !marked.has(line))
      let at = 0
      for (const line of same) {
        at = before.indexOf(line, at) + 1
        expect(at).toBeGreaterThan(0)
      }
      if (before.join('\n') === now.join('\n')) expect(marked.size).toBe(0)
      // And no line is marked without need: one more that is the same would be out of its order.
      expect(same.length).toBe(longestSame(before, now))
    }),
    { numRuns: 1500 },
  )
})
/** Slow and plain. */
function longestSame(a: string[], b: string[]): number {
  const best = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      best[i]![j] =
        a[i - 1] === b[j - 1]
          ? best[i - 1]![j - 1]! + 1
          : Math.max(best[i - 1]![j]!, best[i]![j - 1]!)
  return best[a.length]![b.length]!
}

test('marks: only for a change on the disk, at the start of lines, and gone when it is taken back', () => {
  fc.assert(
    fc.property(
      text,
      fc.array(text, { minLength: 1, maxLength: 4 }),
      fc.nat(20),
      (first, later, n) => {
        const start = first.join('\n')
        let state = EditorState.create({ doc: start, extensions: [freshLines] })
        const put = (insert: string, outside: boolean) => {
          const changes = { from: 0, to: state.doc.length, insert }
          const annotations = outside ? [fromOutside.of(true)] : []
          state = state.update({ changes, annotations }).state
        }
        for (const one of later) {
          put(one.join('\n'), true)
          for (const at of state.field(freshLines).starts)
            expect(state.doc.lineAt(at).from).toBe(at)
          const mine = Math.min(n, state.doc.length)
          const typed = state.update({ changes: { from: mine, insert: 'x\ny' } }).state
          for (const at of typed.field(freshLines).starts)
            expect(typed.doc.lineAt(at).from).toBe(at)
        }
        put(start, true)
        expect(state.field(freshLines).starts).toEqual([])
        put('typed', false)
        expect(state.field(freshLines).starts).toEqual([])
      },
    ),
    { numRuns: 500 },
  )
})

test('the side is never narrower than it can be read, and leaves the text its room whenever it fits', () => {
  const kept = fc.oneof(
    fc.constant(null),
    fc.string(),
    fc.integer({ min: -9, max: 5000 }).map(String),
  )
  fc.assert(
    fc.property(
      fc.integer({ min: 1, max: 4000 }),
      fc.constantFrom(180, 220),
      kept,
      (whole, tree, was) => {
        const most = mostWide(whole, tree)
        const width = sideWide(wantedWidth(was), most)
        expect(width).toBeGreaterThanOrEqual(SIDE_LEAST)
        if (most >= SIDE_LEAST)
          expect(whole - tree - HANDLE - width).toBeGreaterThanOrEqual(EDITOR_LEAST)
      },
    ),
    { numRuns: 1000 },
  )
})
