import type { RefObject } from 'react'
import { isNotePath } from '../routes/knowledge/knowledge-files.ts'
import {
  UnsavedDraftError,
  type useKnowledgeActions,
} from '../routes/knowledge/knowledge-queries.ts'
import { movedPath } from './knowledge-tree-model.ts'

interface Outcome {
  onDone?: () => void
  onError: (error: unknown) => void
}

const notesText = (count: number) => `${count} ${count === 1 ? 'note' : 'notes'}`

const reasons = (items: readonly { path: string; reason: string }[]) =>
  items.map((item) => `${item.path}: ${item.reason}`).join('; ')

/** Moving on the Knowledge page, however it was asked for: a drag, the Folder property, or a dialog. */
export function useKnowledgeMoves({
  actions,
  active,
  flushRef,
  onMoved,
  onLinksChanged,
  onNotice,
  says,
}: {
  actions: ReturnType<typeof useKnowledgeActions>
  active: string | null
  flushRef: RefObject<(() => Promise<boolean>) | null>
  /** Tells the page what every path has become. */
  onMoved: (follow: (path: string) => string) => void
  /** Links were rewritten, maybe also in the open note. */
  onLinksChanged: () => void
  onNotice: (notice: string) => void
  /** After a move that changed who sees the note: that, in the place of where it is. */
  says: (from: string, to: string) => string | null
}) {
  /** The open note is saved first: it may be what moves, or have a link to it. */
  async function saved({ onError }: Outcome): Promise<boolean> {
    if ((await flushRef.current?.()) ?? true) return true
    onError(new UnsavedDraftError())
    return false
  }
  return {
    async moveFile(from: string, to: string, updateLinks: boolean, outcome: Outcome) {
      if (!(await saved(outcome))) return
      actions.move.mutate(
        { from, to, updateLinks },
        {
          onSuccess: (response) => {
            outcome.onDone?.()
            const left =
              response.skipped.length > 0
                ? ` Couldn’t update the links in ${response.skipped.map((item) => item.path).join(', ')}. They still link to the old name.`
                : ''
            const moved = says(from, response.path) ?? `Moved to ${response.path}.`
            onNotice(
              !isNotePath(from)
                ? moved
                : updateLinks
                  ? `${moved} Updated links in ${notesText(response.updatedNotes)}.${left}`
                  : `${moved} Links in other notes were left as they are.`,
            )
            onMoved((path) => (path === from ? response.path : path))
            if (response.updatedNotes > 0 && active !== from) onLinksChanged()
          },
          onError: outcome.onError,
        },
      )
    },
    async moveFolder(from: string, to: string, updateLinks: boolean, outcome: Outcome) {
      if (!(await saved(outcome))) return
      actions.moveFolder.mutate(
        { from, to, updateLinks },
        {
          onSuccess: (result) => {
            outcome.onDone?.()
            // What stayed behind is still where it was.
            const stayed = new Set(result.leftBehind.map((item) => item.path))
            onMoved((path) => (stayed.has(path) ? path : movedPath(path, from, to)))
            if (result.updatedNotes > 0) onLinksChanged()
            onNotice(
              result.leftBehind.length > 0
                ? `Moved ${result.moved} into ${to}; ${result.leftBehind.length} stayed in ${from} (${reasons(result.leftBehind)}).`
                : `Moved the folder to ${to}${result.updatedNotes > 0 ? `; links updated in ${notesText(result.updatedNotes)}` : ''}.`,
            )
          },
          onError: outcome.onError,
        },
      )
    },
    /** Deletes a folder; what is in it goes to the Inbox. */
    async folderToInbox(folder: string, outcome: Outcome) {
      if (!(await saved(outcome))) return
      actions.folderToInbox.mutate(folder, {
        onSuccess: (result) => {
          outcome.onDone?.()
          const to = new Map(result.moved.map((item) => [item.from, item.to]))
          onMoved((path) => to.get(path) ?? path)
          if (result.updatedNotes > 0) onLinksChanged()
          const went =
            result.moved.length > 0 ? `Moved ${result.moved.length} to ${result.inbox}` : ''
          onNotice(
            result.leftBehind.length > 0
              ? `${went || 'Nothing was moved'}; ${result.leftBehind.length} stayed in ${folder} (${reasons(result.leftBehind)}).`
              : `Deleted the folder ${folder}.${went && ` ${went}.`}`,
          )
        },
        onError: outcome.onError,
      })
    },
  }
}

export type KnowledgeMoves = ReturnType<typeof useKnowledgeMoves>
