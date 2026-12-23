import type { ReactNode } from 'react'
import { MarkdownEditor } from './MarkdownEditor.tsx'
import type { NoteMode } from './note-mode.ts'

/**
 * The note's text. The editor stays in place in all three modes (out of sight in Read), so changing the mode never
 * loses the text, the caret or undo. The formatted half is the same editor with editing off, following every change.
 */
export function NoteBody({
  mode,
  source,
  title,
  text,
  editor,
  isMissing,
  onOpenWikilink,
  refreshKey,
}: {
  mode: NoteMode
  source: boolean
  title: string
  text: string
  editor: ReactNode
  isMissing: (target: string) => boolean
  onOpenWikilink: (target: string) => void
  refreshKey: unknown
}) {
  return (
    <div className="kn-body" data-mode={mode}>
      <div
        className="kn-edit-area"
        data-source={source ? 'true' : undefined}
        hidden={mode === 'read'}
      >
        {editor}
      </div>
      {mode !== 'edit' && (
        <div className="kn-read" role="region" aria-label={`${title}, formatted`} tabIndex={0}>
          <MarkdownEditor
            initial={text}
            label={`${title}, as it reads`}
            notes={() => []}
            onChange={() => undefined}
            isMissing={isMissing}
            onOpenWikilink={onOpenWikilink}
            refreshKey={refreshKey}
            readOnly
          />
        </div>
      )}
    </div>
  )
}
