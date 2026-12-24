import type { AgentSummary, KnowledgeChanged } from '@score/contract'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useMediaQuery } from '../data/use-media.ts'
import { useExport } from '../routes/knowledge/knowledge-export.ts'
import { folderOf } from '../routes/knowledge/knowledge-paths.ts'
import {
  knowledgeFailure,
  useKnowledgeActions,
  useKnowledgeInfo,
  useKnowledgeLive,
  useKnowledgeTree,
  useSearch,
} from '../routes/knowledge/knowledge-queries.ts'
import { MemoryAdd } from '../routes/knowledge/memory/MemoryAdd.tsx'
import {
  crossing,
  crossingDone,
  isMemory,
  memoryTakes,
  readerOf,
} from '../routes/knowledge/memory/memory-places.ts'
import { summaryText, useUploadFlow } from '../routes/knowledge/UploadFlow.tsx'
import { BoldLibraryDialogs } from './BoldLibraryDialogs.tsx'
import { BoldLibraryMain } from './BoldLibraryMain.tsx'
import { BoldLibraryNav } from './BoldLibraryNav.tsx'
import {
  PHONE,
  filesInDrag,
  widthOf,
  type Dialog,
  type ExportRequest,
} from './bold-library-model.ts'
import { newestNote, placeIn } from './knowledge-tree-model.ts'
import { useKnowledgeMoves } from './use-knowledge-moves.ts'
import { useOpenFolders } from './use-open-folders.ts'
import { useTreeDrag } from './use-tree-drag.ts'

/** The Knowledge page: the tree left, the note in the middle, what is known about it right (prototype `V.knowledge`). */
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
  // Null: nobody chose one yet, so it is the folder of the open note.
  const [folder, setFolder] = useState<string | null>(null)
  const folders = useOpenFolders()
  const [tag, setTag] = useState<string | null>(null)
  const [epoch, setEpoch] = useState(0)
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
  // A note is already open when there is one: the newest. An explicit choice wins even while the tree is
  // refetching after a create or move.
  const active = useMemo(() => {
    if (selected !== undefined) return selected
    // A phone starts on the list; the first note opens only on wider screens.
    if (phone || section !== 'notes' || !tree.data) return null
    return newestNote(tree.data)
  }, [phone, section, selected, tree.data])
  // The phone shows the list or, once a note is chosen, the note full width with Back. The Files view is a full-width
  // view too.
  const reading = phone && (section === 'files' || selected != null)

  if (openPath && openPath !== openedPath) {
    setOpenedPath(openPath)
    setSelected(openPath)
    setSection('notes')
    if (selected !== openPath) {
      setQuery('')
      setTag(null)
    }
  }
  // Search's `?note=` is removed once consumed: forget it with the parameter, so the same note can be requested again.
  if (!openPath && openedPath !== null) setOpenedPath(null)
  // The open note's row is in sight, whoever opened it; closing its folder afterwards is up to the person.
  const [revealed, setRevealed] = useState<string | null>(null)
  if (active !== revealed) {
    setRevealed(active)
    if (active) {
      folders.reveal(active)
      setFolder(null)
    }
  }
  // A folder that was deleted elsewhere is no longer a choice.
  const chosenFolder =
    folder !== null && (!tree.data || tree.data.folders.includes(folder))
      ? folder
      : folderOf(active ?? '')
  const wanted = section === 'files' ? filesFolder : chosenFolder
  // An agent's folder takes notes only.
  const uploadFolder = isMemory(tree.data, wanted) ? '' : wanted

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
    setSelected(next)
    setSection('notes')
    setQuery('')
    focusNote.current = phone
    onOpened?.(next)
  }

  /** The notes with one tag, in the place of the tree; on a phone the tree's page comes back for it. */
  function showTag(next: string | null) {
    setTag(next)
    setQuery('')
    if (next !== null && phone) {
      setSelected(undefined)
      setSection('notes')
      onOpened?.(null)
    }
  }

  const moves = useKnowledgeMoves({
    actions,
    active,
    flushRef,
    onNotice: setNotice,
    says: (from, to) => {
      const change = crossing(tree.data, agents, from, to)
      return change && crossingDone(change)
    },
    // What was typed during the move keeps the editor: it then asks what to do with the two texts.
    onLinksChanged: () =>
      void (flushRef.current?.() ?? Promise.resolve(true)).then(
        (saved) => saved && setEpoch((count) => count + 1),
      ),
    onMoved: (follow) => {
      folders.follow(follow)
      setFilesFolder(follow)
      setFolder((current) => (current === null ? null : follow(current)))
      if (!active || follow(active) === active) return
      // The same note at another place: a phone that shows the tree stays there.
      if (selected != null || !phone) setSelected(follow(active))
      if (selected != null) onOpened?.(follow(active))
    },
  })
  const failed = (error: unknown) => setNotice(knowledgeFailure(error, 'move it'))
  /** Into or out of an agent's memory only after a question: who sees the note changes with it. */
  function moveInto(path: string, folder: string) {
    const to = placeIn(folder, path)
    if (crossing(tree.data, agents, path, to)) openDialog({ kind: 'memory-move', path, to })
    else void moves.moveFile(path, to, true, { onError: failed })
  }
  const reader = active && section === 'notes' ? readerOf(tree.data, agents, active) : null
  // The epoch in which the line under a note had the focus.
  const [addedAt, setAddedAt] = useState<number | null>(null)
  const drag = useTreeDrag({
    onMove: (path, kind, target) =>
      kind === 'folder'
        ? void moves.moveFolder(path, placeIn(target, path), true, { onError: failed })
        : moveInto(path, target),
    takes: (item, folder) => memoryTakes(tree.data, item, folder),
    onFiles: upload,
    onFilesOver: (target) => {
      if (target !== null) setDragging(true)
      setDropTarget(target)
    },
  })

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
      const target = row ?? nav?.querySelector<HTMLElement>('.bold-knowledge-tree')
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
    if (isMemory(tree.data, folder))
      return setNotice('Memory takes notes only. Add the file to another folder.')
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
        // The Files view may have taken this drop already, into a folder of its own.
        const taken = event.defaultPrevented
        event.preventDefault()
        setDragging(false)
        setDropTarget(null)
        if (taken) return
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
        agents={agents}
        debounced={debounced}
        drag={drag}
        flowBusy={flow.busy}
        folder={chosenFolder}
        folders={folders}
        notice={phone && !reading ? notice : null}
        onDialog={openDialog}
        onDismissNotice={() => setNotice(null)}
        onExport={setExportRequest}
        onFiles={() => {
          setSection('files')
          setQuery('')
        }}
        onFolder={setFolder}
        onTag={showTag}
        onOpen={open}
        onQueryChange={(next) => {
          setQuery(next)
          setTag(null)
        }}
        onUpload={upload}
        query={query}
        reading={reading}
        search={search}
        tag={tag}
        tree={tree}
      />

      <BoldLibraryMain
        actions={actions}
        active={active}
        agents={agents}
        exporter={exporter}
        epoch={epoch}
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
        onFolder={(target) => {
          if (active) moveInto(active, target)
        }}
        onOpen={open}
        onTag={showTag}
        onRegisterFlush={registerFlush}
        onSelectFilesFolder={setFilesFolder}
        onShare={onShare}
        onUpload={upload}
        phone={phone}
        reading={reading}
        roomForSplit={width !== 'narrow'}
        section={section}
        sideFits={width === 'wide'}
        tree={tree}
        under={
          reader &&
          active && (
            <MemoryAdd
              agentId={reader.agentId}
              name={reader.name}
              path={active}
              focused={addedAt === epoch}
              before={() => flushRef.current?.() ?? Promise.resolve(true)}
              onAdded={() => {
                setNotice(`${reader.name} will remember that.`)
                setAddedAt(epoch + 1)
                setEpoch(epoch + 1)
              }}
            />
          )
        }
      />

      <BoldLibraryDialogs
        actions={actions}
        active={active}
        agents={agents}
        dialog={dialog}
        dialogError={dialogError}
        exportRequest={exportRequest}
        exporter={exporter}
        moves={moves}
        onClose={() => setDialog(null)}
        onDialogError={setDialogError}
        onOpen={open}
        onPickFolder={(next) => {
          setFolder(next)
          folders.reveal(`${next}/`)
        }}
        onSelect={setSelected}
        onSetExportRequest={setExportRequest}
        onSetFilesFolder={setFilesFolder}
        onSetNotice={setNotice}
        onSetSection={setSection}
        tree={tree}
        uploadDialogs={flow.dialogs}
      />
    </div>
  )
}
