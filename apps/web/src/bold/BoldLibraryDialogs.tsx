import type { AgentSummary } from '@score/contract'
import type { ReactNode } from 'react'
import { ExportDialog } from '../routes/knowledge/ExportDialog.tsx'
import {
  DeleteDialog,
  FolderDeleteDialog,
  FolderMoveDialog,
  MoveDialog,
  NewFolderDialog,
  NewNoteDialog,
} from '../routes/knowledge/KnowledgeDialogs.tsx'
import { isNotePath } from '../routes/knowledge/knowledge-files.ts'
import type { useExport } from '../routes/knowledge/knowledge-export.ts'
import { baseName } from '../routes/knowledge/knowledge-paths.ts'
import { ForgetDialog, MemoryMoveDialog } from '../routes/knowledge/memory/MemoryDialogs.tsx'
import {
  crossing,
  crossingAhead,
  gitWords,
  isMemory,
  readerOf,
} from '../routes/knowledge/memory/memory-places.ts'
import { useKept, useMemoryFolderActions } from '../routes/knowledge/memory/memory-queries.ts'
import type {
  useKnowledgeActions,
  useKnowledgeTree,
} from '../routes/knowledge/knowledge-queries.ts'
import type { Dialog, ExportRequest } from './bold-library-model.ts'
import type { KnowledgeMoves } from './use-knowledge-moves.ts'

export function BoldLibraryDialogs({
  actions,
  active,
  agents,
  dialog,
  dialogError,
  exportRequest,
  exporter,
  moves,
  onClose,
  onDialogError,
  onOpen,
  onPickFolder,
  onSelect,
  onSetExportRequest,
  onSetFilesFolder,
  onSetNotice,
  onSetSection,
  tree,
  uploadDialogs,
}: {
  actions: ReturnType<typeof useKnowledgeActions>
  active: string | null
  agents: readonly AgentSummary[]
  dialog: Dialog
  dialogError: unknown
  exportRequest: ExportRequest | null
  exporter: ReturnType<typeof useExport>
  moves: KnowledgeMoves
  onClose: () => void
  onDialogError: (error: unknown) => void
  onOpen: (path: string) => void
  /** A new folder of the tree: chosen, and in sight. */
  onPickFolder: (folder: string) => void
  onSelect: (path: string | null | undefined) => void
  onSetExportRequest: (request: ExportRequest | null) => void
  onSetFilesFolder: (folder: string) => void
  onSetNotice: (notice: string) => void
  onSetSection: (section: 'notes' | 'files') => void
  tree: ReturnType<typeof useKnowledgeTree>
  uploadDialogs: ReactNode
}) {
  const outcome = { onDone: onClose, onError: onDialogError }
  const { forget } = useMemoryFolderActions()
  const changes = (from: string, to: string) => crossing(tree.data, agents, from, to)
  const forgetting =
    dialog?.kind === 'delete' && isMemory(tree.data, dialog.path) && isNotePath(dialog.path)
  const kept = useKept(dialog?.kind === 'move' && isNotePath(dialog.path) ? dialog.path : null)
  const moveChange = dialog?.kind === 'memory-move' ? changes(dialog.path, dialog.to) : null

  function forgetNote(path: string) {
    forget.mutate(
      { path },
      {
        onSuccess: () => {
          onClose()
          onSetNotice(`Forgot ${baseName(path)}.`)
          if (path === active) onSelect(null)
        },
        onError: onDialogError,
      },
    )
  }

  function create(newPath: string) {
    actions.save.mutate(
      { path: newPath, body: `# ${baseName(newPath)}\n\n`, etag: null },
      {
        onSuccess: (response) => {
          onClose()
          onOpen(response.path)
        },
        onError: onDialogError,
      },
    )
  }

  return (
    <>
      {dialog?.kind === 'new' && (
        <NewNoteDialog
          initial={dialog.initial}
          busy={actions.save.isPending}
          error={dialogError}
          onSubmit={create}
          onClose={onClose}
        />
      )}
      {dialog?.kind === 'move' && (
        <MoveDialog
          from={dialog.path}
          document={!isNotePath(dialog.path)}
          busy={actions.move.isPending}
          error={dialogError}
          says={(to) => {
            const change = changes(dialog.path, to)
            if (change?.kind !== 'private') return change && crossingAhead(change)
            const git = kept.isPending
              ? 'Looking for older copies…'
              : gitWords(kept.data?.git ?? 'maybe')
            return [crossingAhead(change), git].filter(Boolean).join(' ')
          }}
          onClose={onClose}
          onSubmit={(to, updateLinks) => {
            void moves.moveFile(dialog.path, to, updateLinks, outcome)
          }}
        />
      )}
      {dialog?.kind === 'memory-move' && moveChange && (
        <MemoryMoveDialog
          path={dialog.path}
          change={moveChange}
          busy={actions.move.isPending}
          error={dialogError}
          onClose={onClose}
          onConfirm={() => void moves.moveFile(dialog.path, dialog.to, true, outcome)}
        />
      )}
      {forgetting && (
        <ForgetDialog
          path={dialog.path}
          reader={readerOf(tree.data, agents, dialog.path)}
          busy={forget.isPending}
          error={dialogError}
          onClose={onClose}
          onConfirm={() => forgetNote(dialog.path)}
        />
      )}
      {dialog?.kind === 'delete' && !forgetting && (
        <DeleteDialog
          path={dialog.path}
          document={!isNotePath(dialog.path)}
          busy={actions.remove.isPending || actions.removeDocument.isPending}
          error={dialogError}
          onClose={onClose}
          onConfirm={() => {
            const target = dialog.path
            const mutation = isNotePath(target) ? actions.remove : actions.removeDocument
            mutation.mutate(target, {
              onSuccess: () => {
                onClose()
                onSetNotice(`Deleted ${target}.`)
                if (target === active) onSelect(null)
              },
              onError: onDialogError,
            })
          }}
        />
      )}
      {dialog?.kind === 'folder-move' && (
        <FolderMoveDialog
          from={dialog.path}
          busy={actions.moveFolder.isPending}
          error={dialogError}
          onClose={onClose}
          onSubmit={(to, updateLinks) => {
            void moves.moveFolder(dialog.path, to, updateLinks, outcome)
          }}
        />
      )}
      {dialog?.kind === 'folder-delete' &&
        tree.data &&
        (() => {
          const folder = dialog.path
          const inside = (path: string) => path.startsWith(`${folder}/`)
          return (
            <FolderDeleteDialog
              path={folder}
              notes={tree.data.notes.filter((note) => inside(note.path)).length}
              files={tree.data.documents.filter((document) => inside(document.path)).length}
              folders={tree.data.folders.filter(inside).length}
              busy={actions.folderToInbox.isPending}
              error={dialogError}
              onClose={onClose}
              onConfirm={() => void moves.folderToInbox(folder, outcome)}
            />
          )
        })()}
      {dialog?.kind === 'folder' && (
        <NewFolderDialog
          parent={dialog.parent}
          busy={actions.createFolder.isPending}
          error={dialogError}
          onClose={onClose}
          onSubmit={(folder) =>
            actions.createFolder.mutate(folder, {
              onSuccess: () => {
                onClose()
                if (dialog.fromNav) return onPickFolder(folder)
                onSetFilesFolder(folder)
                onSetSection('files')
              },
              onError: onDialogError,
            })
          }
        />
      )}
      {exportRequest && (
        <ExportDialog
          heading={exportRequest.heading}
          request={exportRequest.request}
          busy={exporter.busy}
          onClose={() => onSetExportRequest(null)}
          onExport={() =>
            void exporter.run(exportRequest.request).then((ok) => {
              if (ok) onSetExportRequest(null)
            })
          }
        />
      )}
      {uploadDialogs}
    </>
  )
}
