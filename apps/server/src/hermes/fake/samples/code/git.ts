import { randomUUID } from 'node:crypto'
import { HttpError } from '../../../../errors.ts'
import type { CodeGit } from '../../../../code/git/code-git.ts'
import type { GitAsk } from '../../../../code/git/git-run.ts'
import { refusalOf } from '../../../../code/git/refusals.ts'
import { isBranch } from '../../../../code/git/refs.ts'
import type { ReviewGit } from '../../../../code/reviews.ts'
import type { CodeSample } from '../../../../start-server-code.ts'
import type { MadeRepo } from './repo.ts'
import { diffOf, historyOf, readTree, writeFile } from './repo.ts'
import { createMadeRemote } from './remote.ts'

// Git, reviews, push and pull of fake mode's sample, on the repository in memory. It says no in the same cases and words as the
// real ones, as far as the page can get there.

const UNDO_MS = 7 * 24 * 60 * 60_000
type Files = readonly { path: string; entry: string }[]
interface Kept {
  root: string
  until: number
  files: {
    path: string
    index: string | undefined
    work: string | undefined
    left: string | undefined
  }[]
}

/** `repoAt`: the made-up repository of this folder, or null. */
export const madeUpGit =
  (repoAt: (root: string) => MadeRepo | null): CodeSample =>
  ({ asks, changed, clock, onError }) => {
    const kept = new Map<string, Kept>()
    const repoOf = ({ root }: { root: string }): MadeRepo => {
      const repo = repoAt(root)
      if (!repo)
        throw new HttpError(
          ...([409, 'conflict'] as const),
          'In fake mode only the sample folder of “builder” has a made-up Git.',
        )
      return repo
    }
    const set = (index: Map<string, string>, name: string, text: string | undefined) =>
      text === undefined ? index.delete(name) : index.set(name, text)
    /** Only what the person saw. */
    const same = (repo: MadeRepo, head: string | null, files: Files, act: GitAsk['act']) => {
      const now = new Map(repo.changes().map((change) => [change.path, change.entry]))
      if (head !== repo.head.id || files.some(({ path, entry }) => now.get(path) !== entry))
        throw refusalOf('changed', '', act)
    }
    const told = <T>(folder: { key: string }, work: () => T): Promise<T> =>
      Promise.resolve()
        .then(work)
        .finally(() => changed.tell(folder.key))

    const git: CodeGit = {
      state: async (folder) => repoOf(folder).state(),
      async diff(folder, path, staged) {
        const repo = repoOf(folder)
        const change = repo.changes().find((one) => one.path === path)
        if (!change || !(staged ? change.staged : change.unstaged))
          throw refusalOf('none', '', 'diff')
        if (change.binary) return { kind: 'binary', path, staged }
        const chosen = repo.index.get(path)
        const [before, after] = staged
          ? [repo.head.tree.get(path), chosen]
          : [chosen, readTree(repo.root).get(path)]
        return { kind: 'text', path, staged, diff: diffOf(path, before, after) }
      },
      stage: (folder, { head, files }) =>
        told(folder, () => {
          const repo = repoOf(folder)
          same(repo, head, files, 'stage')
          const work = readTree(repo.root)
          for (const { path } of files) set(repo.index, path, work.get(path))
          return repo.state()
        }),
      unstage: (folder, { head, files }) =>
        told(folder, () => {
          const repo = repoOf(folder)
          same(repo, head, files, 'unstage')
          for (const { path } of files) set(repo.index, path, repo.head.tree.get(path))
          return repo.state()
        }),
      commit: (folder, { head, files, message }, author) =>
        told(folder, () => {
          const repo = repoOf(folder)
          same(repo, head, files, 'commit')
          const staged = repo.changes().filter((change) => change.staged)
          if (staged.length !== files.length) throw refusalOf('changed', '', 'commit')
          const { id } = repo.commit(message, author, clock.now())
          return { id, git: repo.state() }
        }),
      switch: (folder, { head, branch, create }) =>
        told(folder, () => {
          const repo = repoOf(folder)
          if (!isBranch(branch))
            throw new HttpError(400, 'bad_request', 'Git doesn’t take this name for a branch.')
          same(repo, head, [], 'switch')
          const there = repo.branches.get(branch)
          if (create && there) throw refusalOf('branch_exists', '', 'switch')
          if (!create && !there) throw refusalOf('no_branch', '', 'switch')
          const [from, to] = [repo.head.tree, (there ?? repo.head).tree]
          const differ = [...new Set([...from.keys(), ...to.keys()])].filter((name) => from.get(name) !== to.get(name)) // prettier-ignore
          const open = new Set(repo.changes().map((change) => change.path))
          if (differ.some((name) => open.has(name))) throw refusalOf('in_the_way', '', 'switch')
          for (const name of differ) {
            set(repo.index, name, to.get(name))
            writeFile(repo.root, name, to.get(name))
          }
          if (!there) repo.branches.set(branch, repo.head)
          repo.branch = branch
          return repo.state()
        }),
      discard: (folder, { head, files }) =>
        told(folder, () => {
          const repo = repoOf(folder)
          same(repo, head, files, 'copy')
          const work = readTree(repo.root)
          const taken = files.map(({ path }) => ({
            ...{ path, index: repo.index.get(path), work: work.get(path) },
            left: repo.head.tree.get(path),
          }))
          const undo = { id: randomUUID(), until: clock.now() + UNDO_MS }
          kept.set(undo.id, { root: repo.root, until: undo.until, files: taken })
          for (const { path, left } of taken) {
            set(repo.index, path, left)
            writeFile(repo.root, path, left)
          }
          const until = new Date(undo.until).toISOString()
          return { git: repo.state(), undo: { id: undo.id, until } }
        }),
      undo: (folder, id) =>
        told(folder, () => {
          const repo = repoOf(folder)
          const copy = kept.get(id)
          if (!copy || copy.until <= clock.now())
            throw new HttpError(404, 'not_found', 'Score doesn’t have these changes any more.')
          const work = readTree(repo.root)
          if (copy.files.some(({ path, left }) => work.get(path) !== left))
            throw refusalOf('changed', '', 'undo')
          for (const { path, index, work: text } of copy.files) {
            set(repo.index, path, index)
            writeFile(repo.root, path, text)
          }
          kept.delete(id)
          return repo.state()
        }),
      discarded: async (folder) => {
        const { root } = repoOf(folder)
        return [...kept]
          .filter(([, copy]) => copy.root === root && copy.until > clock.now())
          .map(([id, { until, files }]) => ({
            ...{ id, until: new Date(until).toISOString() },
            ...{ path: files[0]!.path, count: files.length },
          }))
          .reverse()
      },
      executable: async () => new Set(),
    }

    const commitOf = (repo: MadeRepo, id: string) =>
      [...repo.branches.values()].flatMap(historyOf).find((commit) => commit.id === id)
    const review: ReviewGit = {
      tip: async (folder, branch) => repoOf(folder).branches.get(branch)?.id ?? null,
      async changes(folder, base, commitId) {
        const repo = repoOf(folder)
        const [to, other] = [commitOf(repo, commitId), repo.branches.get(base)]
        const known = new Set(other ? historyOf(other) : [])
        const from = to && historyOf(to).find((commit) => known.has(commit))
        if (!to || !from) return null
        return [...new Set([...from.tree.keys(), ...to.tree.keys()])]
          .sort()
          .filter((name) => from.tree.get(name) !== to.tree.get(name))
          .map((path) => ({ path, diff: diffOf(path, from.tree.get(path), to.tree.get(path)) }))
      },
      async filesAt(folder, commitId, paths) {
        const tree = commitOf(repoOf(folder), commitId)?.tree
        return new Map(
          paths.flatMap((path) => {
            const text = tree?.get(path)
            return text === undefined ? [] : [[path, text] as const]
          }),
        )
      },
    }
    return { git, review, remote: createMadeRemote({ asks, changed, clock, onError, repoOf }) }
  }
