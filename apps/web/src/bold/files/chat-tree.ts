import type { ChatFile, ChatResultsJob } from '@score/contract'
import { treeOfPaths, type TreeItem } from '../../components/file-tree/tree-model.ts'

/** What an agent's folder says about a file now. */
export type FileFact = { size: number } | 'gone'

/** The name of a file for `FileFact`s. */
export const factKey = (agentId: string, path: string, folder?: string) =>
  `${agentId}${folder ? `@${folder}` : ''}/${path}`

const jobPrefix = (jobId: string) => `job:${jobId}/`
/** The row of a file in "This chat". */
export const chatRowId = (jobId: string, file: ChatFile) => `${jobPrefix(jobId)}${file.key}`

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

function notesOf({ more, outside, cut }: ChatResultsJob): string[] {
  return [
    ...(more ? ['Older files of this job aren’t listed.'] : []),
    ...(cut
      ? ['There may be more files: a command changed very many, or its folder is very large.']
      : []),
    ...(outside > 0
      ? [
          `${plural(outside, 'file', 'files')} outside the agent’s own folder ${outside === 1 ? 'isn’t' : 'aren’t'} listed.`,
        ]
      : []),
  ]
}

/** "This chat": a folder for each job, newest first, and in it the folders the files' paths make. */
export function chatTree(
  jobs: readonly ChatResultsJob[],
  {
    inView,
    nameOf,
    facts,
  }: {
    /** The job in view starts open; without files of its own, the newest does. */
    inView: string | null
    nameOf: (agentId: string) => string
    facts: ReadonlyMap<string, FileFact>
  },
): TreeItem[] {
  const first = jobs.find((job) => job.jobId === inView) ?? jobs[0]
  return jobs.map((job) => ({
    id: jobPrefix(job.jobId),
    name: job.title,
    kind: 'folder',
    at: job.at,
    open: job === first,
    notes: notesOf(job),
    children: treeOfPaths(
      job.files.map((file) => ({ path: pathOf(file), item: item(job.jobId, file, nameOf, facts) })),
      jobPrefix(job.jobId),
    ),
  }))
}

/** An upload has no folder: it lies in the job itself. */
const pathOf = ({ target, name }: ChatFile) =>
  target.kind === 'workspace' ? target.path : name.replaceAll('/', '∕')

function item(
  jobId: string,
  file: ChatFile,
  nameOf: (agentId: string) => string,
  facts: ReadonlyMap<string, FileFact>,
): TreeItem {
  const { target, name, agentId, at, removed } = file
  const fact =
    target.kind === 'workspace'
      ? facts.get(factKey(agentId, target.path, target.folder))
      : undefined
  return {
    ...{ id: chatRowId(jobId, file), name, kind: 'file', at, by: nameOf(agentId) },
    size: fact === undefined || fact === 'gone' ? file.size : fact.size,
    ...(fact === 'gone' || (removed && fact === undefined) ? { gone: true } : {}),
    ...(name.startsWith('.') ? { hidden: true } : {}),
  }
}
