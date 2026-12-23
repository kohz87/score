import { Link } from 'react-router'
import { FileIcon } from '../../components/file-tree/FileIcon.tsx'
import { activityLabel } from './chat-model.ts'
import type { FileRow } from './files-model.ts'
import { rememberOpenedRow } from './opened-row.ts'

/** The files that a command made beside those that are listed: they are in Files. */
export function MoreFiles({ label, onFiles }: { label: string; onFiles: () => void }) {
  return (
    <button type="button" className="btn sm" onClick={onFiles}>
      {label}
    </button>
  )
}

/** One thing that was made: a page as a light card, for it is the result itself; anything else as a quiet row. */
export function ResultRow({
  row,
  to,
  nameOf,
  gone = false,
}: {
  row: Pick<FileRow, 'key' | 'kind' | 'name' | 'title' | 'by' | 'at'> & {
    /** Where it is, when that isn't a folder. */
    where?: string
  }
  to: string
  nameOf: (agentId: string) => string
  /** Its agent's folder doesn't have it any more: said, and no card. */
  gone?: boolean
}) {
  const who = row.by.map(nameOf).join(', ')
  return (
    <li>
      <Link
        to={to}
        className="bold-files-row"
        data-files-row={row.key}
        data-kind={gone ? 'gone' : row.kind}
        title={row.title}
        onClick={() => {
          rememberOpenedRow(row.key)
        }}
      >
        <FileIcon
          name={row.kind === 'screen' || row.kind === 'link' || row.where ? '.html' : row.name}
          kind="file"
        />
        <span className="bold-files-name">{row.name}</span>
        <span className="bold-files-meta">
          {[
            row.kind,
            row.where,
            who && `by ${who}`,
            gone ? 'no longer there' : activityLabel(row.at),
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
        <span className="bold-files-open" aria-hidden="true">
          Open
        </span>
      </Link>
    </li>
  )
}
