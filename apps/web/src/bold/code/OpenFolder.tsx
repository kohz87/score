import type { AgentSummary, CodeFolder, CodeSearchHit } from '@score/contract'
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import type { Place } from '../../components/code-editor-lines.ts'
import { useMediaQuery } from '../../data/use-media.ts'
import { useSharedWorkspaces } from '../workspaces-queries.ts'
import { AgentPart } from './agent/AgentPart.tsx'
import { CodeHereContext, type CodeHere } from './agent/code-here.ts'
import { createScreen, type Shown } from './agent/on-screen.ts'
import { SideHandle } from './agent/SideHandle.tsx'
import { useAsked } from './agent/use-asked.ts'
import { useSideRoom } from './agent/use-side-room.ts'
import { remember } from './code-links.ts'
import { written } from './code-words.ts'
import { CodeFile } from './CodeFile.tsx'
import { AskDialog } from './AskDialog.tsx'
import { AskRow } from './AskRow.tsx'
import { useAsks } from './asks-queries.ts'
import { CodePanel } from './CodePanel.tsx'
import { CodeSide, partShownLast, type SidePart } from './CodeSide.tsx'
import { CodeTabs } from './CodeTabs.tsx'
import { CodeTerminal } from './CodeTerminal.tsx'
import type { Entry } from './CodeTree.tsx'
import { useCodeEvents, useFolders, useGit, usePresence, useTabs } from './code-queries.ts'
import { GoToFile } from './editor/GoToFile.tsx'
import { forgetPlaces } from './editor/kept-places.ts'
import { useCodeKeys } from './editor/use-code-keys.ts'
import { DiffView } from './DiffView.tsx'
import { EntryDialog } from './EntryDialog.tsx'
import type { EntryAct } from './EntryMenu.tsx'
import { FilesColumn, NO_SEARCH } from './FilesColumn.tsx'
import { RunDiffView } from './RunDiffView.tsx'
import { canSave, isUnsaved, tabsOf, workUnder, type FolderKey } from './tabs-model.ts'
import { troubleKey } from './tabs-session.ts'
import { useCodeTree } from './use-code-tree.ts'

/** From here down the tree and the side are sheets (code-page.css). */
const SHEETS = '(width <= 900px)'
/** A finger doesn't want the keys of a phone over the text it has just opened. */
const isTouch = () => window.matchMedia?.('(pointer: coarse)').matches ?? false

type Diff = { path: string } & ({ staged: boolean } | { messageId: string })

/** One folder: its files at the left, the open ones and the terminal in the middle, an agent and Git at the right. */
export function OpenFolder({
  folder,
  folderKey,
  locked,
  agents,
  first,
  select,
}: {
  folder: CodeFolder
  folderKey: FolderKey
  /** Why nothing can be saved; null when it can. */
  locked: string | null
  agents: readonly AgentSummary[]
  /** From the address: the file that is opened at once. */
  first: { path: string; line: number | null } | null
  /** Where the prototype has the folder's name. */
  select: ReactNode
}) {
  const { ref, root } = folder
  const on = root !== null
  const sheet = useMediaQuery(SHEETS)
  const [shown, setShown] = useState<'tree' | 'side' | null>(null)
  const [dialog, setDialog] = useState<{ act: EntryAct; entry: Entry } | null>(null)
  const [goTo, setGoTo] = useState<{ path: string; place: Place } | null>(
    first?.line == null ? null : { path: first.path, place: { line: first.line } },
  )
  const [searching, setSearching] = useState(NO_SEARCH)
  const [choosing, setChoosing] = useState(false)
  /** In the place of the editor: what was changed in one file, since the last commit or by one answer. */
  const [diff, setDiff] = useState<Diff | null>(null)
  const { measure, most, fits, width, setWidth } = useSideRoom()
  const sideSheet = sheet || !fits
  const [part, setPart] = useState(partShownLast)
  /** The person wants to write to the agent: its box gets the keyboard, once. */
  const [writes, setWrites] = useState(false)
  const wrote = useCallback(() => setWrites(false), [])
  const [screen] = useState(createScreen)
  const [askShown, setAskShown] = useState<string | null>(null)
  const asks = useAsks().data?.asks ?? []
  const ask = asks.find(({ id }) => id === askShown)
  const { session, model, troubles } = useTabs()
  useCodeEvents(on ? folderKey : null)
  const { open, current } = tabsOf(model, folderKey)
  const file = open.find(({ path }) => path === current)
  const tree = useCodeTree(folderKey, on, [
    ...open.map(({ path }) => path),
    ...(first ? [first.path] : []),
  ])
  const hasGit = on && folder.git.state === 'ok' && folder.box.state === 'ready'
  const git = useGit(folderKey, hasGit)
  const presence = usePresence(ref, on).data ?? []
  const projects = useSharedWorkspaces(ref.startsWith('project:')).data
  const working = ref.startsWith('project:')
    ? (projects?.find(({ id }) => ref === `project:${id}`)?.agentIds ?? [])
    : [ref.slice('agent:'.length)]
  const receivers = agents.filter(({ id }) => working.includes(id))
  const asked = useAsked(folderKey, agents, on)
  const lying = file?.disk?.gone ? null : (file?.path ?? null)
  const shownPath = diff ? diff.path : lying
  const shownNow: Shown = { folder: folderKey, name: folder.name, path: shownPath }
  const folders = useFolders().data
  const branch = git.data ? (git.data.branch ?? 'no branch') : null

  useEffect(() => {
    forgetPlaces(`${folderKey}\n`, new Set(open.map(({ path }) => troubleKey(folderKey, path))))
  }, [folderKey, open])

  /** Without a place the file is only shown, where it was read last. */
  function show(path: string, place: Place | null = null) {
    session.open(folderKey, path)
    tree.reveal(path)
    setShown(null)
    setDiff(null)
    setGoTo(place && { path, place })
  }
  function choosePart(next: SidePart) {
    setPart(next)
    remember('part', next)
  }
  function askAgent() {
    screen.putBack()
    choosePart('agent')
    if (sideSheet) setShown('side')
    setWrites(true)
  }
  const here = useMemo<CodeHere>(
    () => ({
      isHere: (one) =>
        one === ref || (root !== null && folders?.find((each) => each.ref === one)?.root === root),
      onChanges(messageId, path) {
        session.open(folderKey, path)
        setShown(null)
        setGoTo(null)
        setDiff({ path, messageId })
      },
    }),
    [folderKey, folders, ref, root, session],
  )
  const showHit = (path: string, { line, column, match }: CodeSearchHit) =>
    show(path, { line, column, length: match.length, quiet: isTouch() })
  function goToFile() {
    setShown(null)
    setChoosing(true)
  }
  useCodeKeys(
    on
      ? {
          file: goToFile,
          search() {
            setSearching((now) => ({ ...now, view: 'search', asked: now.asked + 1 }))
            if (sheet) setShown('tree')
          },
        }
      : {},
  )
  function done(act: EntryAct, entry: Entry, path: string) {
    if (act === 'rename') {
      session.rename(folderKey, entry.path, path)
      tree.renamed(entry.path, path)
    } else if (act === 'delete') {
      session.remove(folderKey, entry.path)
      tree.forget(entry.path)
    } else {
      tree.reveal(path)
      if (act === 'new-folder') tree.toggle(path, true)
      else show(path, { line: null })
    }
    tree.refresh()
  }
  const act = (what: EntryAct, entry: Entry) => setDialog({ act: what, entry })
  const at = branch !== null && (
    <span className="code-branch" title={written(branch)}>
      <span aria-hidden="true">⎇ </span>
      <span className="sr-only">Branch </span>
      {written(branch)}
    </span>
  )
  const sideButton = (
    <button type="button" className="code-pill" onClick={() => setShown('side')}>
      Agent · Git
    </button>
  )
  return (
    <>
      {sheet && (
        <div className="code-top">
          <button type="button" className="code-pill" onClick={() => setShown('tree')}>
            Files
          </button>
          {select}
          {at}
          <span className="code-gap" />
          {sideButton}
        </div>
      )}
      <div
        ref={measure}
        className="code-wrap"
        style={{ '--code-side': `${width}px` } as CSSProperties}
      >
        <CodePanel
          side="tree"
          label="Files"
          sheet={sheet}
          open={shown === 'tree'}
          onClose={() => setShown(null)}
        >
          <FilesColumn
            {...{ on, tree, current, searching }}
            folder={folderKey}
            head={
              !sheet && (
                <div className="code-tree-head">
                  {select}
                  {at}
                </div>
              )
            }
            git={git.data}
            writable={locked === null}
            onSearching={setSearching}
            onGoToFile={goToFile}
            onOpen={(path, typing) => show(path, typing ? { line: null } : null)}
            onHit={showHit}
            onAct={act}
          />
        </CodePanel>
        <div className="code-main">
          <div className="code-tabs-row">
            <CodeTabs
              folder={folderKey}
              model={model}
              session={session}
              onChoose={() => {
                setDiff(null)
                setGoTo(null)
              }}
            />
            {!sheet && sideSheet && <div className="code-side-open">{sideButton}</div>}
          </div>
          <div className="code-file">
            {diff && 'messageId' in diff ? (
              <RunDiffView
                key={`${diff.messageId} ${diff.path}`}
                {...diff}
                onBack={() => setDiff(null)}
              />
            ) : diff ? (
              <DiffView
                key={diff.path}
                folder={folderKey}
                change={git.data?.changes.find(({ path }) => path === diff.path)}
                {...diff}
                onStaged={(staged) => setDiff({ path: diff.path, staged })}
                onBack={() => setDiff(null)}
              />
            ) : file ? (
              <CodeFile
                key={file.path}
                folder={folderKey}
                file={file}
                trouble={troubles.get(troubleKey(folderKey, file.path))}
                session={session}
                agents={agents}
                receivers={receivers}
                presence={presence}
                log={git.data?.log ?? []}
                locked={locked}
                shown={shownNow}
                screen={screen}
                asked={asked.one?.agent}
                onAsk={askAgent}
                goTo={goTo?.path === file.path ? goTo.place : null}
                onPlace={(place) => setGoTo({ path: file.path, place })}
              />
            ) : (
              <p className="code-note">
                {on
                  ? 'Choose a file to read or change it.'
                  : (folder.git.reason ?? 'This folder can’t be opened.')}
              </p>
            )}
          </div>
          <CodeTerminal
            key={ref}
            folder={folder}
            branch={branch}
            askCard={(id) => {
              const one = asks.find((known) => known.id === id)
              return one && <AskRow ask={one} onLook={() => setAskShown(id)} />
            }}
            onAsked={setAskShown}
          />
        </div>
        {!sideSheet && <SideHandle {...{ width, most }} onWidth={setWidth} />}
        <CodePanel
          side="side"
          label="Agent and Git"
          sheet={sideSheet}
          open={shown === 'side'}
          onClose={() => setShown(null)}
        >
          <CodeSide
            part={part}
            onPart={choosePart}
            agent={
              on ? (
                <CodeHereContext value={here}>
                  <AgentPart
                    folder={folderKey}
                    {...{ asked, screen, writes }}
                    onWrites={wrote}
                    shown={shownNow}
                    unsaved={file !== undefined && file.path === shownPath && isUnsaved(file)}
                    onSave={
                      file && locked === null && canSave(file)
                        ? () => void session.save(folderKey, file.path)
                        : null
                    }
                  />
                </CodeHereContext>
              ) : null
            }
            folder={folder}
            folderKey={folderKey}
            git={git.data}
            reading={git.isFetching}
            error={git.error}
            onRetry={() => void git.refetch()}
            asks={asks}
            agents={agents}
            receivers={receivers}
            diff={diff && 'staged' in diff ? diff.path : null}
            onDiff={({ path, staged, unstaged }) => {
              setDiff({ path, staged: staged && !unstaged })
              setGoTo(null)
              setShown(null)
            }}
            onAsk={setAskShown}
            onOpen={(path, line) => show(path, { line })}
          />
        </CodePanel>
      </div>
      {choosing && (
        <GoToFile
          folder={folderKey}
          open={[...open]
            .sort((a, b) => Number(b === file) - Number(a === file))
            .map(({ path }) => path)}
          onOpen={(path, line) => {
            setChoosing(false)
            show(path, { line })
          }}
          onClose={() => setChoosing(false)}
        />
      )}
      {ask && (
        <AskDialog
          key={ask.id}
          ask={ask}
          folderName={folder.name}
          onClose={() => setAskShown(null)}
        />
      )}
      {dialog && (
        <EntryDialog
          act={dialog.act}
          folder={folderKey}
          entry={dialog.entry}
          unsaved={workUnder(model, folderKey, dialog.entry.path).map(({ path }) => path)}
          onDone={(path) => done(dialog.act, dialog.entry, path)}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  )
}
