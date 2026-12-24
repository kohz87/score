import type { AgentSummary, KnowledgeChanged, KnowledgeNoteSummary } from '@score/contract'
import type { ReactNode, RefObject } from 'react'
import { DocumentWorkspace } from '../routes/knowledge/DocumentWorkspace.tsx'
import { FilesView } from '../routes/knowledge/FilesView.tsx'
import { NoteWorkspace } from '../routes/knowledge/NoteWorkspace.tsx'
import { isNotePath } from '../routes/knowledge/knowledge-files.ts'
import type { useExport } from '../routes/knowledge/knowledge-export.ts'
import { folderOf, pathForLinkTarget } from '../routes/knowledge/knowledge-paths.ts'
import type {
  useKnowledgeActions,
  useKnowledgeInfo,
  useKnowledgeTree,
} from '../routes/knowledge/knowledge-queries.ts'
import { placeLabel } from '../routes/knowledge/memory/memory-places.ts'
import { RailIcon } from './shell/RailIcon.tsx'
import { KnowledgeUsedIn } from './KnowledgeUsedIn.tsx'
import type { Dialog } from './bold-library-model.ts'
import { KnowledgeNotice } from './KnowledgeNotice.tsx'

export function BoldLibraryMain({
  active,
  actions,
  agents,
  exporter,
  external,
  epoch,
  filesFolder,
  flowBusy,
  info,
  mainRef,
  notes,
  notice,
  onBack,
  onDialog,
  onDismissExternal,
  onDismissNotice,
  onFolder,
  onOpen,
  onTag,
  onRegisterFlush,
  onSelectFilesFolder,
  onShare,
  onUpload,
  phone,
  reading,
  roomForSplit,
  section,
  sideFits,
  tree,
  under,
}: {
  active: string | null
  actions: ReturnType<typeof useKnowledgeActions>
  agents: AgentSummary[]
  exporter: ReturnType<typeof useExport>
  external: { forPath: string | null; event: KnowledgeChanged } | null
  /** Goes up when Score changed the open note's own links: it is opened again. */
  epoch: number
  filesFolder: string
  flowBusy: boolean
  info: ReturnType<typeof useKnowledgeInfo>
  mainRef: RefObject<HTMLElement | null>
  notes: KnowledgeNoteSummary[]
  notice: string | null
  onBack: () => void
  onDialog: (dialog: Dialog) => void
  onDismissExternal: () => void
  onDismissNotice: () => void
  /** Moves the open note or file into that folder. */
  onFolder: (folder: string) => void
  onTag: (tag: string) => void
  onOpen: (path: string) => void
  onRegisterFlush: (flush: (() => Promise<boolean>) | null) => void
  onSelectFilesFolder: (folder: string) => void
  onShare?: (path: string) => void
  onUpload: (files: File[], folder: string) => void
  phone: boolean
  reading: boolean
  roomForSplit: boolean
  section: 'notes' | 'files'
  sideFits: boolean
  tree: ReturnType<typeof useKnowledgeTree>
  /** Under the text of the open note. */
  under: ReactNode
}) {
  const all = [...notes, ...(tree.data?.documents ?? [])]
  // Agents would find nothing at the address that a chat gets.
  const hidden = all.find((item) => item.path === active)?.access === 'none'
  const share = active && onShare && !hidden ? () => onShare(active) : undefined
  return (
    <section
      className="kn-main bold-library-main"
      data-view={section === 'files' ? 'files' : active ? 'open' : 'blank'}
      aria-label="Library note"
      ref={mainRef}
      hidden={phone && !reading}
    >
      {reading && <h1 className="kn-sr">Knowledge</h1>}
      {reading && (
        <p className="bold-knowledge-crumb">
          <button type="button" onClick={onBack}>
            ‹ Files
          </button>
          {section !== 'files' && active && (
            <span>{placeLabel(tree.data, agents, folderOf(active))}</span>
          )}
        </p>
      )}
      <KnowledgeNotice notice={notice} onDismiss={onDismissNotice} />
      {info.data?.moveIssue && (
        <p className="kn-banner is-warn" role="status">
          {info.data.moveIssue.state === 'pending'
            ? `Move pending: ${info.data.moveIssue.from} to ${info.data.moveIssue.to}. Score is finishing it.`
            : `Move needs attention: ${info.data.moveIssue.message}`}{' '}
          {info.data.moveIssue.state === 'conflicted' && (
            <button type="button" onClick={() => actions.dismissMoveIssue.mutate()}>
              Dismiss
            </button>
          )}
        </p>
      )}
      {info.data && !info.data.gitAvailable && (
        <p className="kn-banner is-warn">
          Git isn’t available for Knowledge. Notes still save; history and undo are unavailable.
        </p>
      )}

      {section === 'files' && tree.data ? (
        <FilesView
          tree={tree.data}
          folder={filesFolder}
          agents={agents}
          onOpenPath={onOpen}
          busy={flowBusy}
          onOpenFolder={onSelectFilesFolder}
          onUpload={onUpload}
          onNewFolder={(parent) => onDialog({ kind: 'folder', parent })}
          onMove={(path) => onDialog({ kind: 'move', path })}
          onDelete={(path) => onDialog({ kind: 'delete', path })}
          exporting={exporter.busy}
          onExport={(request) => void exporter.run(request)}
          onDeleteFolder={(folder) => onDialog({ kind: 'folder-delete', path: folder })}
          onRenameFolder={(folder) => onDialog({ kind: 'folder-move', path: folder })}
        />
      ) : active ? (
        isNotePath(active) ? (
          <NoteWorkspace
            key={`${active}:${epoch}`}
            path={active}
            notes={notes}
            agents={agents}
            agentAccess={info.data?.agentAccess}
            roomForSplit={roomForSplit}
            sideFits={sideFits}
            onFolder={onFolder}
            onTag={onTag}
            usedIn={<KnowledgeUsedIn path={active} notes={notes} agents={agents} />}
            under={under}
            onOpenPath={onOpen}
            external={external?.forPath === active ? external.event : null}
            onDismissExternal={onDismissExternal}
            onCreateLink={(target) =>
              onDialog({
                kind: 'new',
                initial: pathForLinkTarget(target).replace(/\.md$/i, ''),
              })
            }
            onShare={share}
            onMove={() => onDialog({ kind: 'move', path: active })}
            onDelete={() => onDialog({ kind: 'delete', path: active })}
            registerFlush={onRegisterFlush}
          />
        ) : (
          <DocumentWorkspace
            key={active}
            path={active}
            agents={agents}
            agentAccess={info.data?.agentAccess}
            sideFits={sideFits}
            onFolder={onFolder}
            onShare={share}
            onMove={() => onDialog({ kind: 'move', path: active })}
            onDelete={() => onDialog({ kind: 'delete', path: active })}
          />
        )
      ) : (
        <div className="bold-library-blank">
          <RailIcon view="knowledge" size={34} />
          <b>{tree.data?.notes.length === 0 ? 'Knowledge is empty' : 'Pick a note'}</b>
          <span>
            {tree.data?.notes.length === 0
              ? 'Start with a note, or add files.'
              : 'Choose one on the left, or search all of them.'}
          </span>
        </div>
      )}
    </section>
  )
}
