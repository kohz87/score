import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { CodeAuthor, GitChange, GitState } from '@score/contract'
import { unifiedDiff } from '../../../../domain/line-diff.ts'
import { COMMITS } from './files.ts'

// A repository in memory for fake mode, which starts no Git (RT.U4-9): commits, branches and what is staged. The files are the
// real ones of the made-up folder, so an editor, an agent and this see the same.

export type Tree = ReadonlyMap<string, string>
export interface MadeCommit {
  id: string
  parent: MadeCommit | null
  message: string
  author: string
  at: string
  tree: Tree
}

export const digest = (text: string, length = 40): string =>
  createHash('sha256').update(text).digest('hex').slice(0, length)
const markOf = (text: string | undefined) =>
  text === undefined ? '0'.repeat(16) : digest(text, 16)
const LEFT_OUT = new Set(['.git', '.env', 'node_modules'])
const FILES_MAX = 500
const BYTES_MAX = 200_000

/** Every file of the folder as text. Links and large files aren't looked at. */
export function readTree(root: string): Map<string, string> {
  const tree = new Map<string, string>()
  const walk = (inside: string): void => {
    for (const entry of fs.readdirSync(path.join(root, inside), { withFileTypes: true })) {
      const name = inside === '' ? entry.name : `${inside}/${entry.name}`
      if (LEFT_OUT.has(entry.name) || tree.size >= FILES_MAX) continue
      if (entry.isDirectory()) walk(name)
      else if (entry.isFile() && fs.statSync(path.join(root, name)).size <= BYTES_MAX)
        tree.set(name, fs.readFileSync(path.join(root, name), 'utf8'))
    }
  }
  walk('')
  return tree
}

export function writeFile(root: string, name: string, text: string | undefined): void {
  const file = path.join(root, name)
  if (text === undefined) return fs.rmSync(file, { force: true })
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}

/** As Git writes one file of a diff. */
export function diffOf(
  name: string,
  before: string | undefined,
  after: string | undefined,
): string {
  const [, , ...hunks] = unifiedDiff(before ?? '', after ?? '').split('\n')
  return [
    `diff --git a/${name} b/${name}`,
    ...(before === undefined ? ['new file mode 100644'] : []),
    ...(after === undefined ? ['deleted file mode 100644'] : []),
    `--- ${before === undefined ? '/dev/null' : `a/${name}`}`,
    `+++ ${after === undefined ? '/dev/null' : `b/${name}`}`,
    ...hunks,
  ].join('\n')
}

export const historyOf = (from: MadeCommit): MadeCommit[] =>
  from.parent ? [from, ...historyOf(from.parent)] : [from]

export const REMOTE = { name: 'origin', address: 'https://git.example/team/score.git' }

export class MadeRepo {
  readonly branches = new Map<string, MadeCommit>()
  /** What the made-up remote has. */
  readonly there = new Map<string, MadeCommit>()
  branch: string
  index: Map<string, string>

  /** `base`: what lay in the folder before, which every commit has too. */
  constructor(
    readonly root: string,
    base: Tree,
    now: number,
  ) {
    const made: MadeCommit[] = []
    for (const { after, branches, files, message, minutesAgo } of COMMITS) {
      const parent = after === null ? null : made[after]!
      const tree = new Map([...(parent?.tree ?? base), ...Object.entries(files)])
      const at = new Date(now - minutesAgo * 60_000).toISOString()
      const commit = {
        parent,
        message,
        author: 'builder',
        at,
        tree,
        id: digest(`${at} ${message}`),
      }
      made.push(commit)
      for (const branch of branches) this.branches.set(branch, commit)
    }
    this.branch = COMMITS[2]!.branches[0]!
    this.index = new Map(this.head.tree)
    this.there.set('main', made[1]!).set(this.branch, made[1]!)
  }

  get head(): MadeCommit {
    return this.branches.get(this.branch)!
  }

  changes(): GitChange[] {
    const { tree } = this.head
    const work = readTree(this.root)
    return [...new Set([...tree.keys(), ...this.index.keys(), ...work.keys()])]
      .sort()
      .flatMap((name) => {
        const [old, chosen, now] = [tree, this.index, work].map((one) => one.get(name))
        if (old === chosen && chosen === now) return []
        const last = chosen === now ? chosen : now
        const kind = old === undefined ? 'added' : last === undefined ? 'removed' : 'changed'
        return {
          ...{
            path: name,
            kind,
            submodule: false,
            staged: old !== chosen,
            unstaged: chosen !== now,
          },
          binary: [old, chosen, now].some((text) => text?.includes('\0')),
          entry: `${markOf(chosen)}-${markOf(now)}`,
        } as const
      })
  }

  /** Commits of the current branch that the remote doesn't have, the newest first. */
  toPush(): MadeCommit[] {
    const known = new Set([...this.there.values()].flatMap(historyOf))
    return historyOf(this.head).filter((commit) => !known.has(commit))
  }

  state(): GitState {
    const { branch, head } = this
    return {
      ...{ branch, branches: [...this.branches.keys()].sort(), head: head.id, behind: 0 },
      ...{ ahead: this.toPush().length, remote: REMOTE, changes: this.changes(), notShown: 0 },
      atRemote: this.there.has(branch),
      ...{ hooks: false, programs: false },
      log: historyOf(head).map(({ id, author, at, message }) => ({
        ...{ id, author, at, subject: message.split('\n')[0]! },
      })),
    }
  }

  commit(message: string, { name }: CodeAuthor, now: number): MadeCommit {
    const at = new Date(now).toISOString()
    const tree = new Map(this.index)
    const id = digest(JSON.stringify([this.head.id, message, at, [...tree]]))
    const commit = { id, parent: this.head, message: message.trim(), author: name, at, tree }
    this.branches.set(this.branch, commit)
    return commit
  }
}
