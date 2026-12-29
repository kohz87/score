import { HttpError } from '../../errors.ts'

// What people are told of a copy that was removed and is kept for a while (decision 259).

const gb = (bytes: number) => (bytes / 1024 ** 3).toFixed(1).replace(/\.0$/, '')
export const staysWords = (bytes: number, max: number, root: string): string =>
  `Beside packages and caches this copy has ${gb(bytes)} GB, more than Score keeps aside (${gb(max)} GB), so it stays. Take out what you don’t need in ${root}, then remove it.`

const whyOf = (error: unknown): string => {
  const { code } = (error ?? {}) as NodeJS.ErrnoException
  if (code === 'ENOSPC' || code === 'EDQUOT') return ' (the disk is full)'
  return /^E[A-Z0-9]+$/.test(code ?? '') ? ` (${code})` : ''
}
const FAILED = {
  copy: (why: string) =>
    `Score couldn’t remove this copy: it couldn’t keep what is in it first${why}, so nothing was removed. Try again.`,
  files: (why: string) =>
    `Score couldn’t keep what was changed in files that came along${why}, so nothing was removed and this goal didn’t begin. Try again.`,
}
/** Nothing was removed. `cause`: what failed. */
export class NotKept extends HttpError {
  constructor(what: keyof typeof FAILED, cause: unknown, message = FAILED[what](whyOf(cause))) {
    super(409, 'conflict', message)
    this.cause = cause
  }
}

/** Beside what is kept, for whoever finds the folder. */
export const noteOfKept = (of: {
  from: string
  source: string
  branch: string | null
}): string => `Score keeps this for 30 days, and then removes it by itself. A day on which Score doesn’t run may not count.

It comes from: ${of.from}
A copy of the project: ${of.source}
${of.branch === null ? '' : `Its branch: ${of.branch}\n`}
Take what you need from the folder "copy". It may have a hidden folder ".git" with all commits.
`

/** For the note of a goal: what the goal before left in files that are put in place anew. */
export const keptAsideWords = (n: number, where: string): string =>
  `An earlier goal changed ${n === 1 ? 'a file that came along or lies' : `${n} files that came along or lie`} above its copy. What it wrote is kept for 30 days in ${where}.`
