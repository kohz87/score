import { useEffect, useMemo, useRef, useState } from 'react'
import type { AgentSummary, ChatFile } from '@score/contract'
import { useLocation, useSearchParams } from 'react-router'
import { agentDisplayName } from '../bold-agents.ts'
import { useJobResults } from '../bold-results-queries.ts'
import type { ChatResultsRead } from './chat-results-queries.ts'
import { factKey } from '../files/chat-tree.ts'
import { useFileFacts } from '../files/use-folders.ts'
import { samePath } from '../bold-links.ts'
import { EarlierResults } from './EarlierResults.tsx'
import {
  FILE_ROWS_SHOWN,
  fileRows,
  isPage,
  madeFileLink,
  MORE_PAGES,
  restLabel,
  resultFiles,
  screenNameOf,
  typedLink,
  typedRow,
  viewerLink,
} from './files-model.ts'
import { MoreFiles, ResultRow } from './ResultRow.tsx'

/**
 * The Results tab's files and results (3.25.0, DECISIONS 161): what the job in view made, then what the chat's other jobs
 * did (RT.U1-18). A row opens that item in the panel.
 */
export function FilesAndResults({
  jobId,
  chat,
  agents,
  visible = true,
  agentIds = [],
  onFiles,
}: {
  jobId: string | null
  chat: ChatResultsRead
  agents: AgentSummary[]
  /** False while the panel is out of sight (a closed phone sheet): nothing is read until it shows. */
  visible?: boolean
  /** The topic's own agents (its holder and who is busy in it), whose screens' frames refresh the section. */
  agentIds?: readonly string[]
  /** Goes to Files. */
  onFiles: () => void
}) {
  const location = useLocation()
  const [params] = useSearchParams()
  const { results, pending, failed, retry } = useJobResults(jobId, visible, agentIds)
  const [all, setAll] = useState(false)
  const sectionRef = useRef<HTMLElement>(null)
  const names = new Map(agents.map((agent) => [agent.id, agentDisplayName(agent)]))
  const nameOf = (id: string) => names.get(id) ?? id
  const here = chat.jobs.find((job) => job.jobId === jobId)
  const made = fileRows(results, screenNameOf(agents))
  // What commands made (RT.U1-22) is known to the chat's results only; a file that a tool changed too is a row already.
  const byCommands = resultFiles(
    (here?.files ?? []).filter(
      ({ fromCommand, target }) =>
        fromCommand &&
        target.kind === 'workspace' &&
        !made.some((row) => row.kind === 'file' && samePath(row.title, target.path)),
    ),
  )
  const files = [
    ...made.map((row) => ({ row, to: viewerLink(location.search, jobId!, row.tab, row.file) })),
    ...byCommands.files.map((file) => ({
      row: {
        ...{ key: `made:${jobId!}:${file.key}`, name: file.name, at: file.at, file: file.key },
        kind: isPage(file) ? ('page' as const) : ('file' as const),
        title: file.target.kind === 'workspace' ? file.target.path : file.name,
        by: [file.agentId],
      },
      to: madeFileLink(location.search, jobId!, file, jobId),
    })),
  ].sort((a, b) => Number(b.row.kind === 'page') - Number(a.row.kind === 'page'))
  const pagesHere = (here?.pages ?? []).map((page) => ({
    row: typedRow(page),
    to: typedLink(location.search, page.messageId, page.block),
  }))
  // The pages first, those of the chat and those that are files together, newest first.
  const firstFile = files.findIndex(({ row }) => row.kind !== 'page')
  const filePages = firstFile < 0 ? files : files.slice(0, firstFile)
  const rows = [
    ...[...pagesHere, ...filePages].sort((a, b) => b.row.at.localeCompare(a.row.at)),
    ...files.slice(filePages.length),
  ]
  const earlier = chat.jobs.filter(
    (job) =>
      job.jobId !== jobId &&
      (job.morePages || job.pages.length + job.files.filter((file) => !file.removed).length > 0),
  )
  // A page is a big card: one that is gone must not look like a result. Only the folders with pages are read for it.
  const pages = useMemo(
    () => chat.jobs.map((job) => ({ ...job, files: job.files.filter(isPage) })),
    [chat.jobs],
  )
  const facts = useFileFacts(pages, visible)
  const isGone = ({ agentId, target }: ChatFile) =>
    target.kind === 'workspace' &&
    facts.get(factKey(agentId, target.path, target.folder)) === 'gone'
  const goneHere = (here?.files ?? []).filter(isGone)
  const looking = pending || chat.pending
  const shown = all ? rows : rows.slice(0, FILE_ROWS_SHOWN)

  // `?work=results` lands here, at the top of the tab.
  const landed = params.get('work') === 'results'
  useEffect(() => {
    if (landed) sectionRef.current?.scrollIntoView?.({ block: 'start' })
  }, [landed])

  return (
    <section
      ref={sectionRef}
      className="bold-panel-files"
      aria-labelledby="chat-info-files"
      data-testid="files-results"
    >
      {/* The tab says "Results" already; the heading is for a screen reader's list of headings. */}
      <h2 id="chat-info-files" className="bold-sr-only">
        Files and results
      </h2>
      {jobId === null || rows.length + byCommands.rest === 0 ? (
        failed || (chat.failed && earlier.length === 0) ? (
          <p className="bold-panel-card bold-chat-note" role="alert">
            Couldn’t load the files and results.{' '}
            <button
              type="button"
              className="btn sm"
              onClick={() => {
                if (failed) retry()
                if (chat.failed) chat.retry()
              }}
            >
              Retry
            </button>
          </p>
        ) : earlier.length > 0 || here?.morePages ? null : looking ? (
          <p className="bold-panel-card bold-chat-note" role="status">
            Looking at what was made…
          </p>
        ) : (
          <p className="bold-panel-card bold-chat-note">Nothing made in this chat yet</p>
        )
      ) : (
        <>
          <ul className="bold-files-list">
            {shown.map(({ row, to }) => (
              <ResultRow
                key={row.key}
                row={row}
                to={to}
                nameOf={nameOf}
                gone={
                  'file' in row &&
                  goneHere.some(
                    (file) =>
                      file.draftId === row.file || file.key === row.file || file.name === row.title,
                  )
                }
              />
            ))}
          </ul>
          {byCommands.rest > 0 && (
            <MoreFiles label={restLabel(byCommands.rest, rows.length > 0)} onFiles={onFiles} />
          )}
          {rows.length > FILE_ROWS_SHOWN && (
            <button
              type="button"
              className="btn sm"
              aria-expanded={all}
              onClick={() => setAll((open) => !open)}
            >
              {all ? 'Show fewer' : `Show all (${rows.length})`}
            </button>
          )}
        </>
      )}
      {here?.morePages && <p className="bold-chat-note">{MORE_PAGES}</p>}
      <EarlierResults
        results={chat}
        jobs={earlier}
        inView={jobId}
        nameOf={nameOf}
        isGone={isGone}
        onFiles={onFiles}
      />
      {((failed && rows.length > 0) || (chat.failed && rows.length + earlier.length > 0)) && (
        <p className="bold-chat-note" role="alert">
          Some files couldn’t be refreshed.
        </p>
      )}
    </section>
  )
}
