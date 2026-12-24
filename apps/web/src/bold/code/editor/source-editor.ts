import {
  acceptCompletion,
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionStatus,
  selectedCompletionIndex,
  setSelectedCompletion,
} from '@codemirror/autocomplete'
import { indentLess, indentMore } from '@codemirror/commands'
import { bracketMatching, foldGutter, foldKeymap, indentOnInput, indentUnit } from '@codemirror/language' // prettier-ignore
import {
  findNext,
  findPrevious,
  highlightSelectionMatches,
  openSearchPanel,
  search,
  searchKeymap,
  selectNextOccurrence,
} from '@codemirror/search'
import { countColumn, EditorState, Prec, type Extension } from '@codemirror/state'
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  type Command,
} from '@codemirror/view'
import { languageOf } from '../../../components/code-languages.ts'
import { findPanel, showReplace } from './find-panel.ts'
import { freshLines } from './fresh-lines.ts'
import { indentOf } from './indent-of.ts'
import { wordsOfFile } from './suggestions.ts'
import './code-source.css'

// What makes the shared editor the editor of Code (RT.U4-13): find and replace, brackets, folding, suggestions and their keys.
// Loaded with the first file that is opened; Knowledge and Workspace have none of it.

/** Escape, then Tab, leaves the text, also when the Escape took a choice or the search away (NEW U4-13g). */
function leaveByTab(event: KeyboardEvent, view: EditorView): boolean {
  if (event.key === 'Escape' && completionStatus(view.state) === null) view.setTabFocusMode(2000)
  return false
}

/** The first suggestion, or the one the arrows are on. Enter stays a new line until one was chosen: a typed text isn't changed. */
const takeSuggestion: Command = (view) => {
  if (completionStatus(view.state) !== 'active') return false
  if (selectedCompletionIndex(view.state) === null)
    view.dispatch({ effects: setSelectedCompletion(0) })
  acceptCompletion(view)
  return true
}

/** At the cursor to the next step; with something chosen, its whole lines. */
export const indentHere: Command = (view) => {
  const { state } = view
  if (state.readOnly) return false
  if (state.selection.ranges.some((range) => !range.empty)) return indentMore(view)
  const step = state.facet(indentUnit)
  view.dispatch(
    state.update(
      state.changeByRange((range) => {
        const { from, text } = state.doc.lineAt(range.head)
        const column = countColumn(text, state.tabSize, range.head - from)
        const insert = step === '\t' ? step : ' '.repeat(step.length - (column % step.length))
        return {
          changes: { from: range.head, insert },
          range: range.extend(range.head + insert.length, range.head + insert.length),
        }
      }),
      { scrollIntoView: true, userEvent: 'input.indent' },
    ),
  )
  return true
}

/** Find, and with `replace` its second row, in the file or over the whole of what is chosen. */
export function openFind(view: EditorView, replace = false): boolean {
  openSearchPanel(view)
  if (replace && !view.state.readOnly) view.dispatch({ effects: showReplace.of(true) })
  return true
}

const isStill = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

export function sourceExtensions(
  text: string,
  path: string,
  goToLine: () => void,
  ask: () => void = () => {},
): Extension {
  const unit = indentOf(text)
  const language = languageOf(path)
  return [
    highlightSpecialChars(),
    freshLines,
    drawSelection({ cursorBlinkRate: isStill() ? 0 : 1200 }),
    EditorState.allowMultipleSelections.of(true),
    highlightActiveLine(),
    highlightActiveLineGutter(),
    ...[indentUnit.of(unit), EditorState.tabSize.of(unit === '\t' ? 4 : unit.length)],
    ...[bracketMatching(), closeBrackets(), indentOnInput()],
    foldGutter({ markerDOM: foldMark }),
    EditorState.phrases.of({
      ...{ 'Fold line': 'Fold these lines', 'Unfold line': 'Show these lines' },
      ...{ 'folded code': 'folded lines', unfold: 'Show these lines' },
      ...{ 'current match': 'Hit', 'replaced $ matches': 'Replaced $' },
      'replaced match on line $': 'Replaced on line $',
    }),
    search({ top: true, literal: true, createPanel: findPanel }),
    highlightSelectionMatches({ minSelectionLength: 2 }),
    wordsOfFile(language === null || language.name === 'Markdown'),
    autocompletion({ icons: false, selectOnOpen: false, maxRenderedOptions: 30 }),
    Prec.highest(keymap.of([{ key: 'Tab', run: takeSuggestion }])),
    Prec.highest(EditorView.domEventHandlers({ keydown: leaveByTab })),
    keymap.of([
      { key: 'Mod-f', run: (view) => openFind(view), scope: 'editor search-panel' },
      {
        ...{ key: 'Ctrl-h', mac: 'Alt-Mod-f', preventDefault: true, scope: 'editor search-panel' },
        run: (view) => openFind(view, true),
      },
      {
        ...{ key: 'Ctrl-g', preventDefault: true },
        run: () => {
          goToLine()
          return true
        },
      },
      {
        ...{ key: 'Mod-i', preventDefault: true },
        run: () => {
          ask()
          return true
        },
      },
      { mac: 'Cmd-g', run: findNext, shift: findPrevious, preventDefault: true },
      { key: 'Mod-d', run: selectNextOccurrence, preventDefault: true },
      { key: 'Tab', run: indentHere, shift: indentLess },
      ...closeBracketsKeymap,
      ...foldKeymap,
      ...searchKeymap.filter(({ key }) => ['F3', 'Escape', 'Mod-Shift-l'].includes(key ?? '')),
    ]),
  ]
}

function foldMark(open: boolean): HTMLElement {
  const mark = document.createElement('span')
  mark.className = 'code-fold'
  if (open) mark.dataset['open'] = ''
  mark.title = open ? 'Fold these lines' : 'Show these lines'
  return mark
}
