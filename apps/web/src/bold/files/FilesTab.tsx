import type { AgentSummary } from '@score/contract'
import { useLayoutEffect, useMemo, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { FileTree } from '../../components/file-tree/FileTree.tsx'
import {
  trailOf,
  treeRows,
  type SortBy,
  type TreeItem,
} from '../../components/file-tree/tree-model.ts'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { formatBytes } from '../../routes/knowledge/knowledge-files.ts'
import { agentEngine } from '../agent-page/engine-sections.ts'
import { NoFolder } from '../agent-page/NoFolder.tsx'
import { agentDisplayName } from '../bold-agents.ts'
import { activityLabel } from '../chats/chat-model.ts'
import type { ChatResultsRead } from '../chats/chat-results-queries.ts'
import { agentFileLink, madeFileLink } from '../chats/files-model.ts'
import { rememberOpenedRow } from '../chats/opened-row.ts'
import { chatRowId, chatTree } from './chat-tree.ts'
import { FilesCrumbs } from './FilesCrumbs.tsx'
import type { FilesPlace, FilesScope } from './files-state.ts'
import { folderRowPath, useAgentFolder, useFileFacts, useFreshFolders } from './use-folders.ts'
import { OtherFolders } from './OtherFolders.tsx'
import './files.css'

/** Under a name: who made it, how big it is and when; what isn't known is left out. */
function facts({ kind, by, size, at, gone }: TreeItem) {
  if (kind === 'folder') return null
  if (gone) return [by, 'no longer there'].filter(Boolean).join(' · ')
  return [by, typeof size === 'number' && formatBytes(size), at && activityLabel(at)]
    .filter(Boolean)
    .join(' · ')
}

/**
 * Files (RT.U1-18): what the chat made, by job, or the folder of one of its agents, as a tree. For looking only: nothing
 * here renames or deletes.
 */
export function FilesTab({
  results,
  jobId,
  agents,
  members,
  visible,
  place: { state, change },
  open,
}: {
  results: ChatResultsRead
  /** The job in view. */
  jobId: string | null
  agents: AgentSummary[]
  /** The chat's agents, whose folders can be looked at. */
  members: AgentSummary[]
  visible: boolean
  place: FilesPlace
  /** A file is open beside the tree. */
  open: boolean
}) {
  // A job whose agents only typed pages into the chat has no file: those are in Results.
  const jobs = useMemo(
    () => results.jobs.filter((job) => job.files.length > 0 || job.outside > 0 || job.cut),
    [results.jobs],
  )
  const { search } = useLocation()
  const navigate = useNavigate()
  const agent =
    state.scope === 'chat'
      ? undefined
      : members.find(({ id }) => state.scope !== 'chat' && id === state.scope.agentId)
  const inChat = agent === undefined
  const known = useFileFacts(jobs, visible && inChat)
  const folder = useAgentFolder(agent?.id ?? null, state.opened, visible)
  const authors = jobs.flatMap((job) => job.files.map((file) => file.agentId))
  // With nothing made here, what the agents' folders hold is shown instead.
  const watched = jobs.length > 0 ? authors : members.map(({ id }) => id)
  useFreshFolders(agent ? [agent.id] : watched, visible)

  const names = new Map(agents.map((one) => [one.id, agentDisplayName(one)]))
  const items = inChat
    ? chatTree(jobs, {
        inView: jobId,
        nameOf: (id) => names.get(id) ?? id,
        facts: known,
      })
    : (folder.items ?? [])
  const rows = treeRows(items, state)

  /** The address of each file of the chat, by its row. */
  const made = useMemo(
    () =>
      new Map(
        jobs.flatMap((job) =>
          job.files.map((file) => [chatRowId(job.jobId, file), { jobId: job.jobId, file }]),
        ),
      ),
    [jobs],
  )
  function openFile({ id }: TreeItem) {
    const one = made.get(id)
    const to = agent
      ? agentFileLink(search, { agentId: agent.id, path: folderRowPath(agent.id, id) })
      : one && madeFileLink(search, one.jobId, one.file, jobId)
    if (!to) return
    rememberOpenedRow(id)
    change({ picked: id, current: id })
    void navigate(to)
  }

  // Whose missing folder is the reason that nothing is here: the one looked at, or the only one of the chat.
  const owner = agent ?? (members.length === 1 ? members[0] : undefined)
  const offered = owner && agentEngine(owner) === 'score' ? owner : undefined
  const scroller = useRef<HTMLDivElement>(null)
  const from = useRef(state.scroll)
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = from.current
  }, [])

  const pending = inChat ? results.pending : !folder.items && !folder.error
  const error = inChat ? (results.failed ? results.error : null) : folder.error
  const look = (scope: FilesScope) => {
    from.current = 0
    if (scroller.current) scroller.current.scrollTop = 0
    change({ scope, current: null, filter: '', scroll: 0 })
  }
  let empty = null
  if (rows.length === 0) {
    const problem = error != null && (
      <LoadProblem
        className="bold-files-say"
        error={error}
        what={inChat ? 'the files of this chat' : 'this folder'}
        onRetry={() => (inChat ? results.retry() : folder.retry(''))}
      />
    )
    const nothing = (
      <p className="bold-files-say" role="status">
        {pending
          ? 'Loading…'
          : state.filter.trim()
            ? 'No file or folder here has that in its name.'
            : inChat
              ? 'Nothing made in this chat yet.'
              : 'This folder is empty.'}
      </p>
    )
    empty = problem || nothing
    if (inChat && !problem && !pending && jobs.length === 0)
      empty = (
        <>
          {nothing}
          <OtherFolders
            members={members}
            visible={visible}
            onOpen={(agentId) => look({ agentId })}
          />
        </>
      )
    if (offered && !pending && (inChat ? !problem : problem))
      empty = (
        <>
          {inChat && empty}
          <div className="bold-files-make">
            <NoFolder agentId={offered.id} name={agentDisplayName(offered)}>
              {!inChat && problem}
            </NoFolder>
          </div>
        </>
      )
  }

  return (
    <section className="bold-files" aria-label="Files">
      <div className="bold-files-top">
        <select
          className="bold-files-scope"
          aria-label="Whose files"
          value={agent ? `agent:${agent.id}` : 'chat'}
          onChange={({ target: { value } }) =>
            look(value === 'chat' ? 'chat' : { agentId: value.slice('agent:'.length) })
          }
        >
          <option value="chat">This chat</option>
          {members.map((one) => (
            <option key={one.id} value={`agent:${one.id}`}>
              {agentDisplayName(one)}’s folder
            </option>
          ))}
        </select>
        <select
          className="bold-files-sort"
          aria-label="Sort by"
          value={state.sort}
          onChange={(event) => change({ sort: event.target.value as SortBy })}
        >
          <option value="name">By name</option>
          <option value="time">Newest first</option>
        </select>
        <input
          type="search"
          className="bold-files-filter"
          aria-label="Filter by name"
          placeholder="Filter by name"
          value={state.filter}
          onChange={(event) => change({ filter: event.target.value })}
        />
      </div>
      <FilesCrumbs
        top={agent ? `${agentDisplayName(agent)}’s folder` : 'This chat'}
        trail={trailOf(rows, state.current)}
        onGo={(id) => {
          const row = id ?? rows[0]?.id
          if (row === undefined) return
          change({ current: row })
          const tree = scroller.current?.querySelectorAll<HTMLElement>('[role="treeitem"]')
          ;[...(tree ?? [])].find((one) => one.dataset.filesRow === row)?.focus()
        }}
      />
      <div
        ref={scroller}
        className="bold-files-scroll"
        onScroll={(event) => {
          const { scrollTop } = event.currentTarget
          if (scrollTop !== state.scroll) change({ scroll: scrollTop })
        }}
      >
        {empty ?? (
          <FileTree
            label={agent ? `${agentDisplayName(agent)}’s folder` : 'Files of this chat'}
            rows={rows}
            current={state.current}
            selected={open ? state.picked : null}
            meta={facts}
            onCurrent={(id) => change({ current: id })}
            onToggle={(id, is) => change({ opened: new Map(state.opened).set(id, is) })}
            onOpen={openFile}
            onMore={(id) => change({ whole: new Set(state.whole).add(id) })}
            onRetry={(id) => agent && folder.retry(folderRowPath(agent.id, id))}
          />
        )}
        {rows.length > 0 && error != null && (
          <p className="bold-files-say" role="alert">
            This may be out of date: it couldn’t be refreshed.
          </p>
        )}
        {inChat && results.more && jobs.length > 0 && (
          <button
            type="button"
            className="btn sm bold-files-more"
            disabled={results.loadingMore}
            onClick={results.loadMore}
          >
            {results.loadingMore ? 'Loading…' : 'Show earlier jobs'}
          </button>
        )}
        {state.filter.trim() !== '' && (!inChat || results.more) && (
          <p className="bold-files-say">
            {inChat
              ? 'Earlier jobs are searched once they are shown.'
              : 'Only folders you have opened are searched.'}
          </p>
        )}
      </div>
    </section>
  )
}
