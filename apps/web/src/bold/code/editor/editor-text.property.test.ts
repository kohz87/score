import { history, redo, undo } from '@codemirror/commands'
import { replaceAll, replaceNext, setSearchQuery } from '@codemirror/search'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import fc from 'fast-check'
import { afterEach, beforeAll, expect, test } from 'vitest'
import { followText } from '../../../components/code-editor-lines.ts'
import { measureNothing } from '../code-test-helpers.tsx'
import { withEnds, withoutEnds } from '../line-ends.ts'
import { queryOf } from './find-hits.ts'
import { KEPT_FIELDS, keepPlace, placeKept } from './kept-places.ts'
import { indentHere, sourceExtensions } from './source-editor.ts'

// U4-13e: text and line ends survive every edit, replace and undo. The other side is a plain string that the same is done to.

beforeAll(measureNothing)
let view: EditorView | undefined
afterEach(() => view?.destroy())

const extensions = (text: string) => [history(), sourceExtensions(text, 'a.ts', () => undefined)]
const open = (text: string) =>
  new EditorView({ state: EditorState.create({ doc: text, extensions: extensions(text) }) })

const piece = fc.constantFrom('a', 'ab', 'B', '(', ')', '"', '$1', '\\n', '\t', '  ', '\n', 'é', '😀', '\u00a0') // prettier-ignore
const words = (most: number) => fc.array(piece, { maxLength: most }).map((all) => all.join(''))
const act = fc.oneof(
  fc.record({ kind: fc.constant('type' as const), at: fc.nat(), cut: fc.nat(4), text: words(4) }),
  fc.record({ kind: fc.constant('follow' as const), text: words(12) }),
  fc.record({ kind: fc.constant('all' as const), find: words(2), put: words(2) }),
  fc.record({ kind: fc.constant('next' as const), find: words(2), put: words(2) }),
  fc.constant({ kind: 'undo' as const }),
  fc.constant({ kind: 'redo' as const }),
  fc.constant({ kind: 'indent' as const }),
  fc.constant({ kind: 'away' as const }),
)

test('text and line ends survive every edit, replace, undo and a look elsewhere (U4-13e)', () => {
  fc.assert(
    fc.property(
      words(30),
      fc.constantFrom('\n' as const, '\r\n' as const),
      fc.array(act, { maxLength: 25 }),
      (first, eol, acts) => {
        // prettier-ignore
        // A person's file, as it is on the disk.
        const disk = first.replaceAll('\n', eol)
        const file = withoutEnds(disk)
        expect(withEnds(file)).toBe(disk)
        let at = 0
        const past = [file.text]
        view = open(file.text)
        const now = () => view!.state.doc.toString()
        const step = (text: string) => {
          if (text === past[at]) return
          past.splice(at + 1)
          past.push(text)
          at += 1
        }
        for (const one of acts) {
          const text = past[at]!
          if (one.kind === 'type') {
            const from = view.state.doc.lineAt(one.at % (text.length + 1)).from
            const to = Math.min(from + one.cut, text.length)
            // Two typed parts are joined to one step only when they come at once: here each is one of its own.
            view.dispatch({
              changes: { from, to, insert: one.text },
              selection: { anchor: from + one.text.length },
              userEvent: 'input.paste',
            })
            const next = text.slice(0, from) + one.text + text.slice(to)
            // The same text put in again is a step too.
            if (one.text !== '' || to > from) {
              past.splice(at + 1)
              past.push(next)
              at += 1
            }
          } else if (one.kind === 'follow') {
            if (one.text !== text) followText(view, one.text)
            step(one.text)
          } else if (one.kind === 'all' || one.kind === 'next') {
            if (one.find === '') continue
            const query = queryOf({
              ...{ search: one.find, replace: one.put },
              ...{ matchCase: true, wholeWord: false, regexp: false },
            })
            view.dispatch({ effects: setSearchQuery.of(query) })
            if (one.kind === 'all') {
              const hits = text.includes(one.find)
              replaceAll(view)
              const next = text.replaceAll(one.find, () => one.put)
              expect(now()).toBe(next)
              if (hits) {
                past.splice(at + 1)
                past.push(next)
                at += 1
              }
            } else {
              view.dispatch({ selection: { anchor: 0 } })
              // The first press goes to the hit, the second replaces it.
              replaceNext(view)
              if (now() === text && text.includes(one.find)) replaceNext(view)
              const next = text.replace(one.find, () => one.put)
              expect(now()).toBe(next)
              if (text.includes(one.find)) {
                past.splice(at + 1)
                past.push(next)
                at += 1
              }
            }
          } else if (one.kind === 'undo') {
            undo(view)
            at = Math.max(0, at - 1)
          } else if (one.kind === 'redo') {
            redo(view)
            at = Math.min(past.length - 1, at + 1)
          } else if (one.kind === 'indent') {
            const { head } = view.state.selection.main
            view.dispatch({ selection: { anchor: head } })
            indentHere(view)
            const typed = now()
            expect(typed.slice(0, head) + typed.slice(typed.length - (text.length - head))).toBe(
              text,
            )
            expect(typed.slice(head, typed.length - (text.length - head))).toMatch(/^(\t| +)$/)
            past.splice(at + 1)
            past.push(typed)
            at += 1
          } else {
            keepPlace('test', view)
            view.destroy()
            const { state } = placeKept('test')!
            view = new EditorView({
              state: EditorState.fromJSON(state, { extensions: extensions(text) }, KEPT_FIELDS),
            })
          }
          expect(now()).toBe(past[at])
          // What a save would send has only the ends the file had.
          const saved = withEnds({ text: now(), eol: file.eol })
          if (file.eol === '\r\n') expect(saved.replaceAll('\r\n', '')).not.toMatch(/[\r\n]/)
          else expect(saved).not.toContain('\r')
          expect(withoutEnds(saved).text).toBe(now())
        }
        view.destroy()
      },
    ),
    { numRuns: 300 },
  )
}, 60_000)
