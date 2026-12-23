import type { EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import type { KnowledgeNoteSummary } from '@score/contract'
import type { ReactNode } from 'react'

export type Panel = 'heading' | 'code' | 'callout' | 'table' | 'link' | null

export type EditorToolbarProps = {
  view: EditorView | null
  state: EditorState | null
  notes: KnowledgeNoteSummary[]
  /** Problem with the last image, in words. */
  notice: string | null
  onNotice: (message: string | null) => void
  /** Bumps when a keyboard shortcut asks for the link dialog. */
  linkRequest: number
  /** Plain Markdown on or off; without the switch (Split, where the left half always is) the tool isn't there. */
  source?: boolean
  onToggleSource?: () => void
  /** What stands at the end of the row, beside the tools. */
  aside?: ReactNode
}
