import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { syntaxHighlighting } from '@codemirror/language'
import {
  Compartment,
  EditorState,
  type Extension,
  type StateEffect,
  type StateField,
} from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { useEffect, useRef } from 'react'
import {
  chosenLines,
  codeLines,
  followText,
  showLine,
  type CodeLines,
} from './code-editor-lines.ts'
import { languageOf } from './code-languages.ts'
import { scoreHighlight, scoreTheme } from './code-editor-theme.ts'

/** What only the editor of Code has (`bold/code/editor/`): Knowledge and Workspace load none of it. */
export interface SourcePart {
  extensions: (text: string) => Extension
  /** Of this file, when it was open before in this window. */
  kept: KeptPlace | undefined
  fields: Record<string, StateField<unknown>>
  /** The editor goes away. */
  keep: (view: EditorView) => void
}
export interface KeptPlace {
  state: unknown
  scroll: StateEffect<unknown>
}

type Props = {
  value: string
  /** Name of the file; picks the language. */
  path: string
  label: string
  onChange: (text: string) => void
  /** Ctrl/Cmd+S. */
  onSave?: () => void
  /** For Code: numbers and marks beside the lines, no wrapping. Whether it is given never changes. */
  lines?: CodeLines
  /** For Code, too: read once, when the editor is made. */
  source?: SourcePart | undefined
  /** The editor once it is there; null when it is gone. */
  onView?: ((view: EditorView | null) => void) | undefined
}

/** CodeMirror 6 in the Score look, shared by Knowledge and Workspace. `value` is controlled from outside (reload, discard). */
export function CodeEditor({ value, path, label, onChange, onSave, lines, source, onView }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const latest = useRef({ onChange, onSave, lines, onView })
  const beside = useRef<ReturnType<typeof codeLines> | null>(null)
  useEffect(() => {
    latest.current = { onChange, onSave, lines, onView }
  })
  useEffect(() => {
    const parent = host.current
    if (!parent) return
    const language = new Compartment()
    beside.current = lines ? codeLines(() => latest.current.lines, lines) : null
    const extensions = [
      history(),
      keymap.of([
        {
          key: 'Mod-s',
          preventDefault: true,
          run: () => {
            latest.current.onSave?.()
            return true
          },
        },
      ]),
      source ? source.extensions(value) : [],
      keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap]),
      language.of([]),
      syntaxHighlighting(scoreHighlight),
      beside.current ? beside.current.extensions : EditorView.lineWrapping,
      EditorView.contentAttributes.of({
        'aria-label': label,
        'aria-multiline': 'true',
        role: 'textbox',
      }),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) latest.current.onChange(update.state.doc.toString())
      }),
      scoreTheme,
    ]
    const kept = source?.kept
    const state = kept
      ? EditorState.fromJSON(kept.state, { extensions }, source.fields)
      : EditorState.create({ doc: value, extensions })
    const editor = new EditorView({ parent, state, ...(kept && { scrollTo: kept.scroll }) })
    if (kept) {
      const { head } = state.selection.main
      const { number, from } = state.doc.lineAt(head)
      latest.current.lines?.onCursor(number, head - from + 1)
      latest.current.lines?.onChosen?.(chosenLines(state))
    }
    view.current = editor
    latest.current.onView?.(editor)
    // The text is there at once, its colours when the grammar is.
    void languageOf(path)
      ?.load()
      .then((loaded) => {
        if (view.current === editor) editor.dispatch({ effects: language.reconfigure(loaded) })
      })
      // Without its grammar it is a plain text.
      .catch(() => undefined)
    return () => {
      source?.keep(editor)
      editor.destroy()
      view.current = null
      latest.current.onView?.(null)
    }
    // One editor per file; the parent keys it by path.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // Text set from outside (Reload from disk, Discard, a follow of the file on disk).
  useEffect(() => {
    const editor = view.current
    // The editor has one end of a line: a text with Windows' own is the same text, not a change (NEW U4-7a).
    const text = value.replace(/\r\n?/g, '\n')
    if (!editor || editor.state.doc.toString() === text) return
    if (beside.current) followText(editor, text)
    else editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: text } })
  }, [value])
  const { marks, readOnly, goTo } = lines ?? {}
  useEffect(() => {
    if (view.current && marks) beside.current?.mark(view.current, marks)
  }, [marks])
  useEffect(() => {
    if (view.current && readOnly !== undefined) beside.current?.lock(view.current, readOnly)
  }, [readOnly])
  useEffect(() => {
    if (view.current && goTo) showLine(view.current, goTo)
  }, [goTo])
  return <div ref={host} className="code-editor-host" />
}
