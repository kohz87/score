import { useEffect, useRef, useState, type ComponentProps } from 'react'
import { CodeEditor } from '../../../components/CodeEditor.tsx'
import { KEPT_FIELDS, keepPlace, placeKept } from './kept-places.ts'
import { settleLines } from './fresh-lines.ts'
import { openFind, sourceExtensions } from './source-editor.ts'

export interface EditorActs {
  find: (replace: boolean) => void
  /** The marks on changed lines go. */
  settle: () => void
}

/** The shared editor with all that Code has over the others. Loaded with the first file that is opened. */
export function SourceEditor({
  name,
  onGoToLine,
  onAskLines,
  onReady,
  ...props
}: Omit<ComponentProps<typeof CodeEditor>, 'source' | 'onView'> & {
  /** Of the file in this window: its place, folds and undo steps are kept under it. */
  name: string
  onGoToLine: () => void
  onAskLines: () => void
  onReady: (acts: EditorActs | null) => void
}) {
  const latest = useRef({ onGoToLine, onAskLines })
  useEffect(() => {
    latest.current = { onGoToLine, onAskLines }
  })
  const [source] = useState(() => ({
    extensions: (text: string) =>
      sourceExtensions(
        ...([text, props.path] as const),
        () => latest.current.onGoToLine(),
        () => latest.current.onAskLines(),
      ),
    kept: placeKept(name),
    fields: KEPT_FIELDS,
    keep: (view: Parameters<typeof keepPlace>[1]) => keepPlace(name, view),
  }))
  return (
    <CodeEditor
      {...props}
      source={source}
      onView={(view) =>
        onReady(
          view && {
            find: (replace) => openFind(view, replace),
            settle: () => settleLines(view),
          },
        )
      }
    />
  )
}
