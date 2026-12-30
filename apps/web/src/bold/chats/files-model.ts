import {
  isFileToOpen,
  type AgentSummary,
  type ChatFile,
  type ChatPage,
  type JobResults,
} from '@score/contract'
import type { FileTarget } from '../../routes/chat/message-files.ts'
import { isCodingRuntime } from '../../routes/team/quota-view.ts'
import { agentDisplayName } from '../bold-agents.ts'
import { samePath, type WorkbenchTab } from '../bold-links.ts'
import { fileKind } from '../file-kind.ts'
import { isViewerWork } from './panel-model.ts'

/** One line of Files and results (3.25.0): a file, a draft, a screen or a link a topic produced. */
export type FileRow = {
  key: string
  kind: 'file' | 'draft' | 'page' | 'screen' | 'link'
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

/**
 * A coding agent has a screen only where it looked at a page. What is recorded of its commands and files is told in its
 * messages.
 */
export const screenNameOf =
  (agents: readonly Pick<AgentSummary, 'id' | 'name' | 'runtime'>[]) =>
  (id: string, surface: JobResults['screens'][number]['surface']): string | null => {
    const agent = agents.find((one) => one.id === id)
    if (surface !== 'browser' && isCodingRuntime(agent?.runtime)) return null
    return `${agent ? agentDisplayName(agent) : id}’s screen`
  }

/**
 * The rows of one topic's results: the pages handed over, which are the result itself, then the rest, each newest first. A
 * file changed by several cards is one row.
 */
export function fileRows(
  results: JobResults | undefined,
  /** Null: that is no screen. */
  screenName: (agentId: string, surface: JobResults['screens'][number]['surface']) => string | null,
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
        kind: fileKind(card.title) === 'page' ? 'page' : 'draft',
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
    const name = screenName(screen.agentId, screen.surface)
    if (name === null) continue
    rows.set(key, {
      key,
      kind: 'screen',
      name,
      title: screen.caption,
      by: [screen.agentId],
      at: screen.at,
      tab: 'screen',
      file: screen.agentId,
    })
  }
  const isPage = (row: FileRow) => Number(row.kind === 'page')
  return [...rows.values()].sort(
    (a, b) => isPage(b) - isPage(a) || b.at.localeCompare(a.at) || a.key.localeCompare(b.key),
  )
}

export const isPage = (file: ChatFile) => fileKind(file.name) === 'page'

const depthOf = ({ target }: ChatFile) =>
  target.kind === 'workspace' ? target.path.split('/').length : 0

/**
 * What Results lists of the files of a job, the pages first and each newest first, and how many more there are. When its
 * commands made many (a build), only those that a person would open are rows, the ones nearest to the top of the folder
 * first (RT.U1-22). A file that a command removed is no result; Files names it.
 */
export function resultFiles(all: readonly ChatFile[]): { files: ChatFile[]; rest: number } {
  const files = all.filter(({ removed }) => !removed)
  const byCommands = files.filter(({ fromCommand }) => fromCommand)
  const shown =
    byCommands.length <= FILE_ROWS_SHOWN
      ? byCommands
      : byCommands
          .filter(({ name }) => isFileToOpen(name))
          .sort((a, b) => Number(isPage(b)) - Number(isPage(a)) || depthOf(a) - depthOf(b))
          .slice(0, FILE_ROWS_SHOWN)
  const rows = new Set(shown)
  return {
    files: files
      .filter((file) => !file.fromCommand || rows.has(file))
      .sort((a, b) => Number(isPage(b)) - Number(isPage(a))),
    rest: byCommands.length - shown.length,
  }
}

/** "38 more files", or "38 files" when none is listed above it. */
export const restLabel = (rest: number, listed: boolean): string =>
  `${rest} ${listed ? 'more ' : ''}${rest === 1 ? 'file' : 'files'}`

/** Said under a job of which not every page is listed (RT.U1-24f). */
export const MORE_PAGES = 'There may be older pages in the messages of this job.'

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
  params.delete('of')
  if (file) params.set('file', file)
  else params.delete('file')
  return `/b?${params.toString()}`
}

/**
 * The address that opens a file of the chat (RT.U1-18). The chat stays where it is: a file of another job than the one in
 * view is named with that job (`of`), which `job` would have moved the chat to.
 */
export function madeFileLink(
  search: string,
  jobId: string,
  file: ChatFile,
  inView: string | null,
): string {
  const { target, agentId, draftId } = file
  if (draftId === null && target.kind === 'workspace')
    return agentFileLink(search, { agentId, path: target.path, folder: target.folder })
  if (jobId === inView) return viewerLink(search, jobId, 'draft', draftId ?? undefined)
  const params = new URLSearchParams(search)
  params.set('work', 'draft')
  params.set('file', draftId ?? '')
  params.set('of', jobId)
  return `/b?${params.toString()}`
}

/** The address that opens a file of an agent's folder in the panel (RT.U1-13): the job, when there is one, stays. */
export function agentFileLink(search: string, { agentId, path, folder }: FileTarget): string {
  const params = new URLSearchParams(search)
  params.delete('of')
  params.set('work', 'file')
  params.set('file', `${agentId}${folder ? `@${folder}` : ''}/${path}`)
  return `/b?${params.toString()}`
}

/** The address that opens a page or a drawing of a message in the panel (RT.U1-21): the job, when there is one, stays. */
export function typedLink(search: string, messageId: string, block: number): string {
  const params = new URLSearchParams(search)
  params.delete('of')
  params.set('work', 'typed')
  params.set('file', `${messageId}/${block}`)
  return `/b?${params.toString()}`
}

/** The block such an address names; null when it names none. */
export function typedTarget(name: string | null): { messageId: string; block: number } | null {
  const [, messageId, number] = /^(.+)\/([1-9]\d{0,5})$/s.exec(name ?? '') ?? []
  return messageId ? { messageId, block: Number(number) } : null
}

/** A page that an agent typed into the chat, as a row of Results. */
export const typedRow = ({ messageId, block, agentId, title, at }: ChatPage) => ({
  ...{ key: `typed:${messageId}/${block}`, kind: 'page' as const, name: title, title, at },
  ...{ by: [agentId], where: 'in the chat' },
})

/** The file such an address names; null when it names none. */
export function agentFile(name: string | null): FileTarget | null {
  const [, agentId, folder, path] =
    /^([^/]+?)(?:@([0-9a-f]{64}|of:[^/]+))?\/(.+)$/s.exec(name ?? '') ?? []
  return agentId && path ? { agentId, path, ...(folder ? { folder } : {}) } : null
}

/**
 * Where a file named in a chat opens, always in that chat's panel: as the job's result when it is one, else from the
 * agent's folder. Null for a path outside that folder, which Score can't open. `loose`, `there`: see `RoomFiles.linkFor`.
 */
export function chatFileLink(
  search: string,
  target: FileTarget,
  job: { id: string; results: JobResults } | null,
  loose = false,
  there = true,
): string | null {
  const { agentId, path } = target
  if (job) {
    const made = fileRows(job.results, (id) => id)
    const changed = made.find((row) => row.kind === 'file' && samePath(row.title, path))
    if (changed) return viewerLink(search, job.id, 'code', changed.file)
    const called = made.filter(
      (row) =>
        (row.kind === 'file' || row.kind === 'draft' || row.kind === 'page') &&
        row.by.includes(agentId) &&
        baseName(row.title) === path,
    )
    if (loose && called.length === 1)
      return viewerLink(search, job.id, called[0]!.tab, called[0]!.file)
  }
  return !there || /^[/~]/.test(path) ? null : agentFileLink(search, target)
}

/** The address that closes the open file, leaving everything else as it was. */
export function viewerClosedSearch(params: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(params)
  next.delete('work')
  next.delete('file')
  next.delete('of')
  return next
}

/** Takes an open file out of an address that goes to another job: the file belongs to the one it was opened from. */
export function dropFile(params: URLSearchParams): void {
  if (isViewerWork(params.get('work'))) params.delete('work')
  params.delete('file')
  params.delete('of')
}
