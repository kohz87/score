import path from 'node:path'
import type { GoalGitLook, GoalGitOut } from '@score/contract'
import { isInside } from '../../workspace/policy.ts'
import { canSave, type Why } from './leave-out.ts'
import type { FolderLook } from './look-folder.ts'

// The look as the person gets it (decision 258): every file that would be saved, by name, and what stays out. Pure.

const OUT = 5000
/** What to look at comes first. */
const ORDER: readonly Why[] = ['shape', 'key', 'password', 'large', 'link', 'repository', 'name', 'unread', 'ignored', 'packages', 'again'] // prettier-ignore
/** Nobody has to know where each of these lies. */
const ALIKE: ReadonlySet<Why> = new Set(['packages', 'again'])

export function shownOf(
  { files, maybe, out, ignore }: FolderLook,
  { root, home, isSure, seen }: { root: string; home: string; isSure: boolean; seen: string },
): GoalGitLook {
  const names = [...files.map(([name]) => name), ...(ignore ? ['.gitignore'] : [])].sort()
  const rows = new Map<string, GoalGitOut>()
  for (const { path: name, why, isLoose, isSaved } of out) {
    const last = path.posix.basename(name)
    const key = ALIKE.has(why) && !isLoose ? `${why} ${last}` : `${why} /${name}`
    const row = rows.get(key)
    rows.set(key, row ? { ...row, name: last, count: row.count + 1 } : { name, count: 1, why, isLoose, isSaved, canSave: canSave(why, name) }) // prettier-ignore
  }
  const all = [...rows.values()].sort(
    (a, b) => ORDER.indexOf(a.why) - ORDER.indexOf(b.why) || (a.name < b.name ? -1 : 1),
  )
  return {
    folder: isInside(home, root) ? path.join('~', path.relative(home, root)) : root,
    ...{ names, maybe: maybe.map(({ path: name, ...one }) => ({ name, ...one })) },
    ...{ out: all.slice(0, OUT), outMore: Math.max(0, all.length - OUT) },
    ...{ list: ignore === null ? 'same' : ignore.before === null ? 'new' : 'more', isSure, seen },
  }
}
