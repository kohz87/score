import type { ChatFile, ChatResultsJob } from '@score/contract'
import { useState } from 'react'
import { useLocation } from 'react-router'
import { activityLabel } from './chat-model.ts'
import type { ChatResultsRead } from './chat-results-queries.ts'
import {
  FILE_ROWS_SHOWN,
  isPage,
  madeFileLink,
  MORE_PAGES,
  restLabel,
  resultFiles,
  typedLink,
  typedRow,
} from './files-model.ts'
import { MoreFiles, ResultRow } from './ResultRow.tsx'

/** What the chat's other jobs made (RT.U1-18), newest job first, some jobs at a time. */
export function EarlierResults({
  results,
  jobs,
  inView,
  nameOf,
  isGone,
  onFiles,
}: {
  results: ChatResultsRead
  jobs: readonly ChatResultsJob[]
  inView: string | null
  nameOf: (agentId: string) => string
  isGone: (file: ChatFile) => boolean
  onFiles: () => void
}) {
  if (jobs.length === 0) return null
  return (
    <section className="bold-earlier" aria-labelledby="bold-earlier-title">
      <h2 id="bold-earlier-title">Earlier in this chat</h2>
      {jobs.map((job) => (
        <EarlierJob key={job.jobId} {...{ job, inView, nameOf, isGone, onFiles }} />
      ))}
      {results.more && (
        <button
          type="button"
          className="btn sm"
          disabled={results.loadingMore}
          onClick={results.loadMore}
        >
          {results.loadingMore ? 'Loading…' : 'Show earlier jobs'}
        </button>
      )}
    </section>
  )
}

function EarlierJob({
  job,
  inView,
  nameOf,
  isGone,
  onFiles,
}: {
  job: ChatResultsJob
  inView: string | null
  nameOf: (agentId: string) => string
  isGone: (file: ChatFile) => boolean
  onFiles: () => void
}) {
  const { search } = useLocation()
  const [all, setAll] = useState(false)
  const { files, rest } = resultFiles(job.files)
  const count = files.length + job.pages.length
  const left = Math.max(0, FILE_ROWS_SHOWN - job.pages.length)
  return (
    <section className="bold-earlier-job" aria-label={job.title}>
      <h3>
        <span>{job.title}</span>
        <span className="bold-earlier-at">{activityLabel(job.at)}</span>
      </h3>
      <ul className="bold-files-list">
        {job.pages.slice(0, all ? undefined : FILE_ROWS_SHOWN).map((page) => (
          <ResultRow
            key={`${page.messageId}/${page.block}`}
            row={typedRow(page)}
            to={typedLink(search, page.messageId, page.block)}
            nameOf={nameOf}
          />
        ))}
        {files.slice(0, all ? undefined : left).map((file) => (
          <ResultRow
            key={file.key}
            row={{
              ...{ key: `made:${job.jobId}:${file.key}`, name: file.name, at: file.at },
              kind: isPage(file) ? 'page' : 'file',
              title: file.target.kind === 'workspace' ? file.target.path : file.name,
              by: [file.agentId],
            }}
            to={madeFileLink(search, job.jobId, file, inView)}
            nameOf={nameOf}
            gone={isGone(file)}
          />
        ))}
      </ul>
      {rest > 0 && <MoreFiles label={restLabel(rest, count > 0)} onFiles={onFiles} />}
      {job.morePages && <p className="bold-chat-note">{MORE_PAGES}</p>}
      {count > FILE_ROWS_SHOWN && (
        <button
          type="button"
          className="btn sm"
          aria-expanded={all}
          onClick={() => setAll((open) => !open)}
        >
          {all ? 'Show fewer' : `Show all (${count})`}
        </button>
      )}
    </section>
  )
}
