import type { AgentSummary, KnowledgeChanged, KnowledgeNoteSummary } from '@score/contract'
import type { ReactNode } from 'react'

export type Session = { body: string; etag: string; version: number }
export type Status = 'saved' | 'dirty' | 'saving' | 'error'

export type NoteWorkspaceProps = {
  path: string
  notes: KnowledgeNoteSummary[]
  agents: AgentSummary[]
  /** Where a wikilink or a moved-note link opens. The classic page uses the router; the bold Library stays in its panel. */
  onOpenPath?: (path: string) => void
  /** The latest `knowledge.changed` for this note that did not come from this browser. */
  external: KnowledgeChanged | null
  onDismissExternal: () => void
  onCreateLink: (target: string) => void
  onMove: () => void
  onDelete: () => void
  /** Leaves a reference to this note in a chat's message box; missing while no chat can take it. */
  onShare?: () => void
  /** Whether the page is wide enough for text and formatted text side by side. */
  roomForSplit: boolean
  /** Whether it has room for the column with the properties; else they are a sheet. */
  sideFits: boolean
  /** Moves the note into that folder ('' = the top level). */
  onFolder: (folder: string) => void
  /** Shows the notes with that tag. */
  onTag?: (tag: string) => void
  /** Settings' switch for agents (undefined until it is read). */
  agentAccess: boolean | undefined
  /** The card that says where the note is used. */
  usedIn?: ReactNode
  /** Under the text: what a note of memory has there. */
  under?: ReactNode
  /** Lets the page save the open draft before it moves the note. */
  registerFlush: (flush: (() => Promise<boolean>) | null) => void
}
