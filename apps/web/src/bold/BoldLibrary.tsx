import type { AgentSummary, KnowledgeChanged } from '@score/contract'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useMediaQuery } from '../data/use-media.ts'
import { useExport } from '../routes/knowledge/knowledge-export.ts'
import { isNotePath } from '../routes/knowledge/knowledge-files.ts'
import { folderOf } from '../routes/knowledge/knowledge-paths.ts'
import {
  useKnowledgeActions,
  useKnowledgeInfo,
  useKnowledgeLive,
  useKnowledgeTree,
  useSearch,
} from '../routes/knowledge/knowledge-queries.ts'
import { summaryText, useUploadFlow } from '../routes/knowledge/UploadFlow.tsx'
import { BoldLibraryDialogs } from './BoldLibraryDialogs.tsx'
import { BoldLibraryMain } from './BoldLibraryMain.tsx'
import { BoldLibraryNav } from './BoldLibraryNav.tsx'
import {
  DOCUMENTS,
  PHONE,
  filesInDrag,
  folderInForce,
  isShown,
  listEntries,
  widthOf,
  type Dialog,
  type ExportRequest,
} from './bold-library-model.ts'

/** The Knowledge page: one list left, the note in the middle, what is known about it right (prototype `V.knowledge`). */
export function BoldLibrary({
  agents,
  openPath = null,
  onOpened,
  onShare,
}: {
  agents: AgentSummary[]
  /** The page keeps `?note=` in step with the open note (null: none open). */
  onOpened?: (path: string | null) => void
  /** Share to a chat; missing while no chat can take it. */
  onShare?: (path: string) => void
  /** A note named by `?note=` (Search); a new path wins even after someone picked another note by hand. */
  openPath?: string | null
}) {
  const phone = useMediaQuery(PHONE)
  const [folder, setFolder] = useState('')
  // The phone page's Back returns focus to the note just left in the list (or the list).
  const [returnedFrom, setReturnedFrom] = useState<string | null | undefined>(undefined)
  const [picks, setPicks] = useState(0)
  // Measured, since a CSS container would also contain the editor's fixed dialogs and upload toast.
  const rootRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState<'narrow' | 'mid' | 'wide'>('narrow')
  useLayoutEffect(() => {
    const element = rootRef.current
    if (!element || typeof ResizeObserver === 'undefined') return
    // Before the first paint, so a wide page doesn't open its first note as a narrow one.
    setWidth(widthOf(element.getBoundingClientRect().width))
    const observer = new ResizeObserver(([entry]) =>
      setWidth(widthOf(entry?.contentRect.width ?? 0)),
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const info = useKnowledgeInfo()
  const tree = useKnowledgeTree()
  const actions = useKnowledgeActions()
  const mainRef = useRef<HTMLElement>(null)
  const flushRef = useRef<(() => Promise<boolean>) | null>(null)
  const registerFlush = (flush: (() => Promise<boolean>) | null) => {
    flushRef.current = flush
  }
  const [section, setSection] = useState<'notes' | 'files'>('notes')
  // `undefined` means "no explicit choice yet"; null keeps the blank state after the open note is deleted.
  const [selected, setSelected] = useState<string | null | undefined>(undefined)
  const [openedPath, setOpenedPath] = useState<string | null>(null)
  const [filesFolder, setFilesFolder] = useState('')
  const [query, setQuery] = useState('')
  const [debounced, setDebounced] = useState('')
  const [dragging, setDragging] = useState(false)
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const focusNote = useRef(false)
  const lastOpenedPath = useRef<string | null>(null)
  const [dialog, setDialog] = useState<Dialog>(null)
  const inForce = folderInForce(folder, tree.data)
  // A note opened from Search or a link must not be missing from the list beside it.
  function revealPath(path: string) {
    if (!isShown(path, inForce, !isNotePath(path))) setFolder('')
  }
  const [dialogError, setDialogError] = useState<unknown>(null)
  const [exportRequest, setExportRequest] = useState<ExportRequest | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [external, setExternal] = useState<{
    forPath: string | null
    event: KnowledgeChanged
  } | null>(null)
  const search = useSearch(debounced)
  const exporter = useExport(setNotice)
  const flow = useUploadFlow((summary) => {
    const text = summaryText(summary)
    if (text) setNotice(text)
  })
  const notes = useMemo(() => tree.data?.notes ?? [], [tree.data])
  // A note is already open when there is one: the list's first. An explicit choice wins even while the tree is
  // refetching after a create or move.
  const active = useMemo(() => {
    if (selected !== undefined) return selected
    // A phone starts on the list; the first note opens only on wider screens.
    if (phone || section !== 'notes' || !tree.data) return null
    return listEntries(tree.data, '').find((entry) => !entry.document)?.path ?? null
  }, [phone, section, selected, tree.data])
  // The phone shows the list or, once a note is chosen, the note full width with Back. The Files view is a full-width
  // view too.
  const reading = phone && (section === 'files' || selected != null)

  if (openPath && openPath !== openedPath) {
    setOpenedPath(openPath)
    revealPath(openPath)
    setSelected(openPath)
    setSection('notes')
    if (selected !== openPath) setQuery('')
  }
  // Search's `?note=` is removed once consumed: forget it with the parameter, so the same note can be requested again.
  if (!openPath && openedPath !== null) setOpenedPath(null)
  const chosenFolder = inForce === DOCUMENTS ? '' : inForce
  const uploadFolder = section === 'files' ? filesFolder : chosenFolder || folderOf(active ?? '')

  useEffect(() => {
    if (openedPath === null) {
      lastOpenedPath.current = null
      return
    }
    if (lastOpenedPath.current === openedPath) return
    lastOpenedPath.current = openedPath
    focusNote.current = phone
  }, [openedPath, phone])

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), 250)
    return () => clearTimeout(timer)
  }, [query])

  // The same event refreshes every Knowledge query; here it also marks the open note as changed elsewhere.
  useKnowledgeLive((event) => {
    if (event.by !== 'you' && (event.path === active || event.to === active))
      setExternal({ forPath: active, event })
  })

  function open(next: string) {
    // Picking the note already open still moves focus to it (the list button that had focus folds away).
    setPicks((count) => count + 1)
    revealPath(next)
    setSelected(next)
    setSection('notes')
    setQuery('')
    focusNote.current = phone
    onOpened?.(next)
  }

  useEffect(() => {
    if (!phone || !focusNote.current) return
    let frame = 0
    let tries = 0
    const moveToHeading = () => {
      const main = mainRef.current
      const heading = main?.querySelector<HTMLElement>('.kn-note-head h2')
      if (!heading && tries++ < 40) {
        frame = requestAnimationFrame(moveToHeading)
        return
      }
      if (!heading) return
      focusNote.current = false
      main?.scrollIntoView?.({ block: 'start' })
      heading.tabIndex = -1
      heading.focus({ preventScroll: true })
    }
    frame = requestAnimationFrame(moveToHeading)
    return () => cancelAnimationFrame(frame)
  }, [active, phone, section, picks])

  useEffect(() => {
    if (returnedFrom === undefined || reading) return
    const frame = requestAnimationFrame(() => {
      const nav = rootRef.current?.querySelector<HTMLElement>('.bold-library-nav')
      const row = [...(nav?.querySelectorAll<HTMLElement>('[data-path]') ?? [])].find(
        (item) => item.dataset.path === returnedFrom,
      )
      const target = row ?? nav?.querySelector<HTMLElement>('.bold-knowledge-list')
      if (target) {
        target.tabIndex = row ? 0 : -1
        target.focus()
      }
      setReturnedFrom(undefined)
    })
    return () => cancelAnimationFrame(frame)
  }, [returnedFrom, reading, tree.data])

  function openDialog(next: Dialog) {
    setDialogError(null)
    setDialog(next)
  }

  function upload(files: File[], folder: string) {
    setDragging(false)
    setDropTarget(null)
    if (files.length === 0) return
    void flow.start(
      files.map((file) => ({ name: file.name, blob: file })),
      folder,
    )
  }

  return (
    <div
      ref={rootRef}
      className="bold-library"
      data-testid="bold-library"
      data-width={width}
      onDragOver={(event) => {
        if (!filesInDrag(event)) return
        event.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
        setDragging(false)
        setDropTarget(null)
      }}
      onDrop={(event) => {
        if (!filesInDrag(event)) return
        event.preventDefault()
        setDragging(false)
        setDropTarget(null)
        // A file row in the Files view already handled this drop with its own folder.
        if (event.defaultPrevented) return
        upload([...event.dataTransfer.files], uploadFolder)
      }}
    >
      {dragging && (
        <p className="kn-drop-hint" role="status">
          {(dropTarget ?? uploadFolder) ? (
            <>
              Drop to add the files to <code>{dropTarget ?? uploadFolder}</code>
            </>
          ) : (
            'Drop to add the files to the top level of Knowledge (not into a folder)'
          )}
        </p>
      )}
      <BoldLibraryNav
        active={section === 'notes' ? active : null}
        debounced={debounced}
        dropTarget={dropTarget}
        flowBusy={flow.busy}
        folder={inForce}
        onDialog={openDialog}
        onDragging={setDragging}
        onDropTarget={setDropTarget}
        onExportAll={() =>
          setExportRequest({ request: { all: true }, heading: 'Export all of Knowledge' })
        }
        onFiles={() => {
          setSection('files')
          setQuery('')
        }}
        onFolder={(next) => {
          setFolder(next)
          setSection('notes')
        }}
        onOpen={open}
        onQueryChange={setQuery}
        onUpload={upload}
        query={query}
        reading={reading}
        search={search}
        tree={tree}
        uploadFolder={uploadFolder}
      />

      <BoldLibraryMain
        actions={actions}
        active={active}
        agents={agents}
        exporter={exporter}
        external={external}
        filesFolder={filesFolder}
        flowBusy={flow.busy}
        info={info}
        mainRef={mainRef}
        notes={notes}
        notice={notice}
        onBack={() => {
          setReturnedFrom(active ?? null)
          setSelected(undefined)
          setSection('notes')
          onOpened?.(null)
        }}
        onDialog={openDialog}
        onDismissExternal={() => setExternal(null)}
        onDismissNotice={() => setNotice(null)}
        onOpen={open}
        onRegisterFlush={registerFlush}
        onSelectFilesFolder={setFilesFolder}
        onShare={onShare}
        onUpload={upload}
        phone={phone}
        reading={reading}
        roomForSplit={width !== 'narrow'}
        section={section}
        tree={tree}
      />

      <BoldLibraryDialogs
        actions={actions}
        active={active}
        dialog={dialog}
        dialogError={dialogError}
        exportRequest={exportRequest}
        exporter={exporter}
        flushRef={flushRef}
        info={info}
        onClose={() => setDialog(null)}
        onDialogError={setDialogError}
        onOpen={open}
        onSelect={setSelected}
        onSetExportRequest={setExportRequest}
        onSetFilesFolder={setFilesFolder}
        onSetNotice={setNotice}
        onSetPickedFolder={setFolder}
        onSetSection={setSection}
        tree={tree}
        uploadDialogs={flow.dialogs}
      />
    </div>
  )
}
