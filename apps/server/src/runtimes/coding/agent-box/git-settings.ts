import { spawnSync } from 'node:child_process'
import { lstatSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { isInside } from '../../../workspace/policy.ts'

// Which files of a project Git's own settings lead to (decision 266): a file they include, a folder of hooks, the program of a
// filter. Whoever can change one of them runs what they like in the next `git status` outside the box.

/** Settings whose value is no file and no command. */
const PLAIN =
  /^(?:user|author|committer|branch|color|advice|init|push|pull|fetch)\.|^remote\..*\.(?:url|pushurl|fetch)$/
/** These name a place that Git reads as soon as it is there. */
const PLACE =
  /^(?:include\.path|includeif\..*\.path|core\.(?:hookspath|attributesfile|excludesfile))$/
const MOST_BYTES = 1024 * 1024

export interface Named {
  /** Files and folders that are there. */
  kept: string[]
  /** Places that are empty and must stay so. */
  empty: string[]
}

/** The entries of `git config --list -z --show-origin`. */
export function readSettings(text: string): { origin: string; key: string; value: string }[] {
  const parts = text.split('\0')
  const found: { origin: string; key: string; value: string }[] = []
  for (let at = 0; at + 1 < parts.length; at += 2) {
    const entry = parts[at + 1]!
    const cut = entry.indexOf('\n')
    const [key, value] = cut < 0 ? [entry, ''] : [entry.slice(0, cut), entry.slice(cut + 1)]
    found.push({ origin: parts[at]!, key: key.toLowerCase(), value })
  }
  return found
}

const isThere = (path: string): boolean => {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}
/** Where it leads, through links in the folders above too. */
const realPlace = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/** What the settings name inside `folder`. `tree`: the files of this repository; `git`: its `.git`. */
export function namedBy(
  settings: ReturnType<typeof readSettings>,
  {
    folder,
    tree,
    git,
    home = homedir(),
  }: { folder: string; tree: string; git: string; home?: string },
): Named {
  const kept = new Set<string>()
  const empty = new Set<string>()
  const look = (path: string, isPlace: boolean) => {
    for (const one of new Set([path, realPlace(path)])) {
      if (one === folder || one === tree || one === git || !isInside(folder, one)) continue
      if (isThere(one)) kept.add(one)
      else if (isPlace) empty.add(one)
    }
  }
  for (const { origin, key, value } of settings) {
    if (origin.startsWith('file:')) look(resolve(tree, origin.slice(5)), false)
    if (PLAIN.test(key)) continue
    const isPlace = PLACE.test(key)
    const words = isPlace ? [value] : value.split(/[\s"'=;&|()<>]+/)
    for (const word of words) {
      if (word === '' || /^-+$|\0/.test(word)) continue
      const path = word.startsWith('~/') ? join(home, word.slice(2)) : word
      // An included file is looked for beside the file that names it, everything else from the project.
      const from =
        key.startsWith('include') && origin.startsWith('file:')
          ? resolve(tree, origin.slice(5), '..')
          : tree
      look(resolve(from, path), isPlace)
    }
  }
  return { kept: [...kept], empty: [...empty] }
}

/** Folders inside the project that the index names as repositories of their own: Git looks into each when it looks at the project. */
export function repositoriesIn(tree: string, git: string): string[] {
  const { status, stdout } = spawnSync(
    '/usr/bin/git',
    [
      '-c',
      'core.fsmonitor=false',
      `--git-dir=${git}`,
      `--work-tree=${tree}`,
      'ls-files',
      '--stage',
      '-z',
    ],
    {
      cwd: tree,
      // What is missing of the repository would be fetched, with a program that the project's settings name (AB-15).
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
      encoding: 'utf8',
      maxBuffer: 64 * MOST_BYTES,
      timeout: 10_000,
      stdio: ['ignore', 'pipe', 'ignore'],
    },
  )
  // One that Git can't read names nothing to it either.
  if (status !== 0) return []
  return stdout
    .split('\0')
    .filter((line) => line.startsWith('160000 '))
    .map((line) => resolve(tree, line.slice(line.indexOf('\t') + 1)))
}

/** Asks Git itself, which knows the person's settings too. It starts nothing for this question. Throws when it can't say. */
export function askGit(tree: string, git: string): ReturnType<typeof readSettings> {
  const { status, stdout } = spawnSync(
    '/usr/bin/git',
    [`--git-dir=${git}`, `--work-tree=${tree}`, 'config', '--list', '-z', '--show-origin'],
    {
      cwd: tree,
      encoding: 'utf8',
      maxBuffer: MOST_BYTES,
      timeout: 5_000,
      stdio: ['ignore', 'pipe', 'ignore'],
    },
  )
  if (status !== 0) throw new Error('Git’s settings of this project can’t be read')
  return readSettings(stdout)
}
