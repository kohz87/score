import type { AgentSummary, CodeFolder } from '@score/contract'
import { useState, type ReactNode } from 'react'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { useMediaQuery } from '../../data/use-media.ts'
import { useSharedWorkspaces } from '../workspaces-queries.ts'
import { written } from './code-words.ts'
import { CodeFile } from './CodeFile.tsx'
import { AskDialog } from './AskDialog.tsx'
import { AskRow } from './AskRow.tsx'
import { useAsks } from './asks-queries.ts'
import { CodePanel } from './CodePanel.tsx'
import { CodeSide } from './CodeSide.tsx'
import { CodeTabs } from './CodeTabs.tsx'
import { CodeTerminal } from './CodeTerminal.tsx'
import { CodeTree, type Entry } from './CodeTree.tsx'
import { useCodeEvents, useGit, usePresence, useTabs } from './code-queries.ts'
import { DiffView } from './DiffView.tsx'
import { EntryDialog } from './EntryDialog.tsx'
import type { EntryAct } from './EntryMenu.tsx'
import { tabsOf, workUnder, type FolderKey } from './tabs-model.ts'
import { troubleKey } from './tabs-session.ts'
import { lettersOf, useCodeTree } from './use-code-tree.ts'

/** From here down the tree and the side are sheets (code-page.css). */
const SHEETS = '(width <= 900px)'
const TOP: Entry = { path: '', kind: 'folder' }

/** One folder: its files at the left, the open ones and the terminal in the middle, Git at the right. */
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
  const [goTo, setGoTo] = useState<{ line: number } | null>(
    first?.line == null ? null : { line: first.line },
  )
  /** In the place of the editor: what was changed in one file. */
  const [diff, setDiff] = useState<{ path: string; staged: boolean } | null>(null)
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
  const branch = git.data ? (git.data.branch ?? 'no branch') : null

  function show(path: string, typing = false, line = 1) {
    session.open(folderKey, path)
    tree.reveal(path)
    setShown(null)
    setDiff(null)
    // The keyboard goes on in the file; a finger or a mouse doesn't want the keys of a phone.
    setGoTo(typing ? { line } : null)
  }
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
      else show(path, true)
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
  const files = (
    <>
      {!sheet && (
        <div className="code-tree-head">
          {select}
          {at}
        </div>
      )}
      {!on ? (
        <p className="code-note">No files to show.</p>
      ) : (
        <>
          {tree.top.isPending && (
            <p className="code-note" role="status">
              Loading…
            </p>
          )}
          {tree.top.isError && (
            <LoadProblem
              className="code-note"
              error={tree.top.error}
              what="the files of this folder"
              onRetry={() => void tree.top.refetch()}
            />
          )}
          {tree.top.data && tree.rows.length === 0 && (
            <p className="code-note">This folder is empty.</p>
          )}
          <CodeTree
            tree={tree}
            current={current}
            letters={lettersOf(git.data)}
            writable={locked === null}
            onOpen={show}
            onAct={act}
          />
          {locked === null && tree.top.data && (
            <div className="code-tree-new">
              <button type="button" className="code-pill" onClick={() => act('new-file', TOP)}>
                New file…
              </button>
              <button type="button" className="code-pill" onClick={() => act('new-folder', TOP)}>
                New folder…
              </button>
            </div>
          )}
        </>
      )}
    </>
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
          <button type="button" className="code-pill" onClick={() => setShown('side')}>
            Git
          </button>
        </div>
      )}
      <div className="code-wrap">
        <CodePanel
          side="tree"
          label="Files"
          sheet={sheet}
          open={shown === 'tree'}
          onClose={() => setShown(null)}
        >
          {files}
        </CodePanel>
        <div className="code-main">
          <CodeTabs
            folder={folderKey}
            model={model}
            session={session}
            onChoose={() => setDiff(null)}
          />
          <div className="code-file">
            {diff ? (
              <DiffView
                key={diff.path}
                folder={folderKey}
                change={git.data?.changes.find(({ path }) => path === diff.path)}
                {...diff}
                onStaged={(staged) => setDiff({ ...diff, staged })}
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
                goTo={goTo}
                onLine={(line) => setGoTo({ line })}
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
        <CodePanel
          side="side"
          label="Git"
          sheet={sheet}
          open={shown === 'side'}
          onClose={() => setShown(null)}
        >
          <CodeSide
            folder={folder}
            folderKey={folderKey}
            git={git.data}
            reading={git.isFetching}
            error={git.error}
            onRetry={() => void git.refetch()}
            asks={asks}
            agents={agents}
            receivers={receivers}
            diff={diff?.path ?? null}
            onDiff={({ path, staged, unstaged }) => {
              setDiff({ path, staged: staged && !unstaged })
              setShown(null)
            }}
            onAsk={setAskShown}
            onOpen={(path, line) => show(path, true, line)}
          />
        </CodePanel>
      </div>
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
