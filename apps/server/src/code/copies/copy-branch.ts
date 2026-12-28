import { randomUUID } from 'node:crypto'
import { HttpError } from '../../errors.ts'
import { refusalOf } from '../git/refusals.ts'
import { isBranch } from '../git/refs.ts'

// The names of a copy's branches (decision 239).

export function branchFor(id: string, n: number, main: string, wanted?: string): string {
  const branch = wanted ?? `work-${id.slice(0, 8)}-${n}`
  if (!isBranch(branch))
    throw new HttpError(400, 'bad_request', 'Git doesn’t take this name for a branch.')
  if (branch === main) throw refusalOf('branch_exists', '', 'job')
  return branch
}
/** Names that nobody has: for the next job, because an agent may have made one of its name itself, and for what is open. */
export function ownNames(id: string, jobs: number, branch: string) {
  const own = randomUUID().slice(0, 4)
  return { other: `${branch}-${own}`, aside: `kept-${id.slice(0, 8)}-${jobs}-${own}` }
}
