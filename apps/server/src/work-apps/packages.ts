import { lstatSync, readdirSync, type Dirent } from 'node:fs'
import { join, relative } from 'node:path'
import type { Layer } from '../runtimes/confine/args.ts'

// The packages of an app in its box (decision 252). A goal's copy has none, for Git ignores them, and there is no network to fetch
// them. So the box shows those of the person's own folder, under a layer in memory that takes every change: nothing in the box can write into
// the folder itself, and the layer is gone with the box. No link leads there from the copy, so an agent has no way to it either.

const NAME = 'node_modules'
const DEEP = 4
const LOOKED_MAX = 4000
const LAYERS_MAX = 60

/** Real folders alone: a link in either place leads somewhere nobody chose. */
const isFolder = (path: string): boolean => {
  try {
    return lstatSync(path).isDirectory()
  } catch {
    return false
  }
}
const listed = (path: string): Dirent[] => {
  try {
    return readdirSync(path, { withFileTypes: true })
  } catch {
    return []
  }
}
const isThere = (copy: string, path: string): boolean =>
  path.split('/').every((_, at, all) => isFolder(join(copy, ...all.slice(0, at + 1))))

/** Which folders of packages the copy lacks, by their path in the project. */
export function missingPackages(project: string, copy: string): string[] {
  const found: string[] = []
  const folders: [path: string, deep: number][] = [[project, 0]]
  for (let looked = 0; folders.length > 0 && looked < LOOKED_MAX; looked += 1) {
    const [folder, deep] = folders.shift()!
    const inside = relative(project, folder)
    if (inside !== '' && !isThere(copy, inside)) continue
    for (const one of listed(folder)) {
      if (!one.isDirectory()) continue
      const path = join(folder, one.name)
      if (one.name === NAME) {
        const own = lstatSync(join(copy, inside, NAME), { throwIfNoEntry: false })
        // One that was installed in the copy is newer than the person's; a link there isn't followed.
        if (!own || (own.isDirectory() && listed(join(copy, inside, NAME)).length === 0))
          found.push(join(inside, NAME))
      } else if (deep < DEEP && !one.name.startsWith('.')) folders.push([path, deep + 1])
    }
  }
  return found.slice(0, LAYERS_MAX)
}

export const packageLayers = (project: string, copy: string): Layer[] =>
  missingPackages(project, copy).map((path) => ({
    from: join(project, path),
    at: join(copy, path),
  }))
