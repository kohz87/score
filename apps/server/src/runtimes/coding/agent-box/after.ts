import {
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  type Dirent,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { isInside } from '../../../workspace/policy.ts'
import { repositoriesIn } from './git-settings.ts'
import { inFolder, setAside, withoutLinks } from './in-folder.ts'
import { isRules, PACKAGES, COPIES } from './names.ts'
import { isBare, isHarmlessGit, type Survey } from './survey.ts'

// What a command left in the project that a program outside the box would follow or run (decision 266). No mount can keep a new
// file from being made in a folder that is writable, so this looks while a command runs and once more when it is over.

export type Known = Pick<Survey, 'empty' | 'links' | 'gits' | 'known'>

const linkAt = (path: string): string | null => {
  try {
    return readlinkSync(path)
  } catch {
    return null
  }
}
const isThere = (path: string): boolean => {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

/** A repository with its files, and each copy that Git made of it. */
function treesOf(git: string): [tree: string, git: string][] {
  const all = join(git, COPIES)
  const copies = isThere(all) ? readdirSync(all) : []
  return [
    [dirname(git), git],
    ...copies.flatMap((name): [string, string][] => {
      try {
        const place = readFileSync(join(all, name, 'gitdir'), 'utf8').trim()
        return [[dirname(resolve(all, name, place)), join(all, name)]]
      } catch {
        return []
      }
    }),
  ]
}

/** The quick part, about every second. Returns what it took away or gave another name. */
export function tidy({ empty, links, gits }: Known): string[] {
  const done: string[] = []
  const stays = (path: string) => links.has(path) && linkAt(path) === links.get(path)
  for (const git of gits) done.push(...withoutLinks(git, stays))
  for (const path of empty) if (isThere(path) && setAside(path) !== null) done.push(path)
  for (const [path, target] of links)
    if (linkAt(path) !== target) {
      if (isThere(path)) setAside(path)
      inFolder(dirname(path), (way) => symlinkSync(target, join(way, basename(path))))
      done.push(path)
    }
  return done
}

/** The whole project: repositories and rules for programs that weren't there before. */
export function tidyAll(folder: string, known: Known): string[] {
  const done = tidy(known)
  const look = (at: string, copies: boolean): void => {
    let entries: Dirent[]
    try {
      entries = readdirSync(at, { withFileTypes: true })
    } catch {
      return
    }
    const head = join(at, 'HEAD')
    if (isBare(new Set(entries.map(({ name }) => name))) && !known.known.has(head))
      if (!isHarmlessGit(at, known.gits) && setAside(head) !== null) done.push(head)
    for (const entry of entries) {
      const { name } = entry
      const path = join(at, name)
      const isGit = name === '.git'
      if ((isGit || isRules(name)) && !known.known.has(path)) {
        // A copy of the project brings the project's own rules along; Git made it from what is committed.
        const mayStay = isGit ? isHarmlessGit(path, known.gits) : copies
        if (!mayStay && setAside(path) !== null) done.push(path)
        continue
      }
      if (isGit || !entry.isDirectory() || name === PACKAGES) continue
      if (name === '.claude') {
        const all = join(path, COPIES)
        if (isThere(all))
          for (const copy of readdirSync(all, { withFileTypes: true }))
            if (copy.isDirectory()) look(join(all, copy.name), true)
      } else look(path, copies)
    }
  }
  look(folder, false)
  // Also where nobody looks through all, as among the packages.
  for (const [tree, git] of known.gits.flatMap(treesOf))
    for (const repository of isInside(folder, tree) ? repositoriesIn(tree, git) : []) {
      const path = join(repository, '.git')
      if (!isInside(folder, path) || known.known.has(path) || !isThere(path)) continue
      if (!isHarmlessGit(path, known.gits) && setAside(path) !== null) done.push(path)
    }
  return done
}
