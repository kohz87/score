import type { KnowledgeExportRequest } from '@score/contract'

export type Dialog =
  | { kind: 'new'; initial: string }
  | { kind: 'move'; path: string }
  | { kind: 'delete'; path: string }
  /** A move that changes who sees the note: asked first. */
  | { kind: 'memory-move'; path: string; to: string }
  | { kind: 'folder'; parent: string; fromNav?: boolean }
  | { kind: 'folder-move'; path: string }
  | { kind: 'folder-delete'; path: string }
  | null

export type ExportRequest = { request: KnowledgeExportRequest; heading: string }

/** The page shows the list or one note where the shell itself switches to its phone layout. */
export const PHONE = '(max-width: 860px)'

/** The page's own width decides its columns: beside the note there must be room for the tree (290px), and in `wide` for
 *  the right column (310px) with two readable halves of a split note left between them. */
export const widthOf = (width: number): 'narrow' | 'mid' | 'wide' =>
  width >= 1216 ? 'wide' : width >= 860 ? 'mid' : 'narrow'

export const filesInDrag = (event: { dataTransfer: DataTransfer }) =>
  event.dataTransfer.types.includes('Files')
