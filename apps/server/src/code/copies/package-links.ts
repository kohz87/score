import path from 'node:path'

/**
 * A link among the packages of a project as it stands in a copy: it leads to the same place there. Null: it leads out of the
 * project, or nobody can tell from its text alone, and then the copy goes without it. `at`: the folder it lies in, in the project.
 */
export function linkInCopy(target: string, at: string, source: string): string | null {
  const near = path.isAbsolute(target) ? path.relative(path.join(source, at), target) : target
  const names = near.split('/').filter((name) => name !== '' && name !== '.')
  // After a name, ".." leads up from wherever a link of that name leads.
  const first = names.findIndex((name) => name !== '..')
  if (first !== -1 && names.includes('..', first)) return null
  const end = path.join(at, near)
  return end === '..' || end.startsWith('../') || path.isAbsolute(end) ? null : near || '.'
}
