import type { JobResults } from '@score/contract'
import type { WorkbenchTab } from '../bold-links.ts'
import { isViewerWork } from './panel-model.ts'

/** One line of Files and results (3.25.0): a file, a draft, a screen or a link a topic produced. */
export type FileRow = {
  key: string
  kind: 'file' | 'draft' | 'screen' | 'link'
  name: string
  title: string
  /** The agents that made it (ids), in order. */
  by: string[]
  at: string
  tab: WorkbenchTab
  file?: string
}

/** How many rows Results shows before "Show all (N)". */
export const FILE_ROWS_SHOWN = 6

function baseName(path: string): string {
  const parts = path.split('/').filter(Boolean)
  return parts[parts.length - 1] ?? path
}

function linkName(url: string): string {
  try {
    return new URL(url).host || url
  } catch {
    return url
  }
}

/** The rows of one topic's results, newest first. A file changed by several cards is one row. */
export function fileRows(
  results: JobResults | undefined,
  screenName: (agentId: string) => string,
): FileRow[] {
  if (!results) return []
  const rows = new Map<string, FileRow>()
  for (const card of results.items) {
    if (card.kind === 'change') {
      for (const file of card.files) {
        const key = `code:${file.path}`
        const seen = rows.get(key)
        if (seen) {
          if (card.at > seen.at) seen.at = card.at
          seen.by = [...new Set([...seen.by, ...file.by])]
        } else
          rows.set(key, {
            key,
            kind: 'file',
            name: baseName(file.path),
            title: file.path,
            by: [...file.by],
            at: card.at,
            tab: 'code',
            file: file.path,
          })
      }
    } else if (card.kind === 'draft') {
      rows.set(`draft:${card.id}`, {
        key: `draft:${card.id}`,
        kind: 'draft',
        name: card.title,
        title: card.title,
        by: [card.agentId],
        at: card.at,
        tab: 'draft',
        file: card.id,
      })
    } else {
      const name = card.title ?? linkName(card.url)
      rows.set(`link:${card.id}`, {
        key: `link:${card.id}`,
        kind: 'link',
        name,
        title: card.url,
        by: [card.agentId],
        at: card.at,
        tab: 'screen',
        file: card.agentId,
      })
    }
  }
  for (const screen of results.screens) {
    const key = `screen:${screen.agentId}`
    rows.set(key, {
      key,
      kind: 'screen',
      name: screenName(screen.agentId),
      title: screen.caption,
      by: [screen.agentId],
      at: screen.at,
      tab: 'screen',
      file: screen.agentId,
    })
  }
  return [...rows.values()].sort((a, b) => b.at.localeCompare(a.at) || a.key.localeCompare(b.key))
}

/** The address that opens a row in the panel: the current address plus the topic, the tab and the file. */
export function viewerLink(
  search: string,
  jobId: string,
  tab: WorkbenchTab,
  file?: string,
): string {
  const params = new URLSearchParams(search)
  params.set('job', jobId)
  params.set('work', tab)
  if (file) params.set('file', file)
  else params.delete('file')
  return `/b?${params.toString()}`
}

/** The address that closes the open file, leaving everything else as it was. */
export function viewerClosedSearch(params: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(params)
  next.delete('work')
  next.delete('file')
  return next
}

/** Takes an open file out of an address that goes to another job: the file belongs to the one it was opened from. */
export function dropFile(params: URLSearchParams): void {
  if (isViewerWork(params.get('work'))) params.delete('work')
  params.delete('file')
}
