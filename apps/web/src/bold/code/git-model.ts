import type {
  AgentSummary,
  CodeComment,
  CodeReview,
  GitChange,
  GitLogEntry,
  GitState,
} from '@score/contract'
import { CODE_LOG_MAX } from '@score/contract'
import { mayHoldKey } from './code-words.ts'

// What the side of Code makes of a state of Git (RT.U4-8). Pure.

export const SHOWN = 100
/** Every staged file is among the shown ones: a commit names what the person saw. */
export function shownCount(changes: readonly GitChange[], all: boolean): number {
  if (all) return changes.length
  return Math.min(
    changes.length,
    Math.max(SHOWN, changes.findLastIndex(({ staged }) => staged) + 1),
  )
}

/** Code neither stages nor discards these: another repository, and two versions that somebody has to bring together. */
export const isHandsOff = ({ kind, submodule }: GitChange) => submodule || kind === 'conflict'
export const seenOf = ({ path, entry }: GitChange) => ({ path, entry })
/** What "All" stages: not a file whose name says that it may hold a key, which is ticked by itself. */
export const forAll = (changes: readonly GitChange[]) =>
  changes.filter((change) => !isHandsOff(change) && !mayHoldKey(change.path))
/** How the box "All" stands. Null: there is nothing for it. */
export function allTicked(changes: readonly GitChange[]): boolean | 'some' | null {
  const those = forAll(changes)
  if (those.length === 0) return null
  if (those.every(({ staged, unstaged }) => staged && !unstaged)) return true
  return changes.some((change) => change.staged && !isHandsOff(change)) ? 'some' : false
}
export const stagedOf = ({ changes }: GitState) => changes.filter(({ staged }) => staged)

export interface Difference {
  branch: boolean
  head: boolean
  /** Files whose change is another one now, came or went. */
  paths: string[]
}
/** Between what the person saw and what is there. */
export function whatChanged(before: GitState, after: GitState): Difference {
  const entries = (state: GitState) =>
    new Map(state.changes.map(({ path, entry }) => [path, entry] as const))
  const [was, is] = [entries(before), entries(after)]
  return {
    branch: before.branch !== after.branch,
    head: before.head !== after.head,
    paths: [...new Set([...was.keys(), ...is.keys()])].filter((p) => was.get(p) !== is.get(p)),
  }
}

const commits = (count: number) => `${count} ${count === 1 ? 'commit' : 'commits'}`
/** What Git in the folder knows of the remote. */
export function aheadWords({
  ahead,
  behind,
  atRemote,
}: Pick<GitState, 'ahead' | 'behind' | 'atRemote'>): string {
  if (!atRemote) return 'This branch isn’t on the remote yet.'
  if (ahead === 0 && behind === 0) return 'Nothing to push that Git knows of'
  return [
    ...(ahead > 0 ? [`${commits(ahead)} to push`] : []),
    ...(behind > 0 ? [`${commits(behind)} to pull`] : []),
  ].join(', ')
}

/** "2 commits ago", counted in the log of Git; empty when another branch is checked out. */
export function reviewedAgo(
  { branch, commitId }: Pick<CodeReview, 'branch' | 'commitId'>,
  git: Pick<GitState, 'branch'> & { log: readonly GitLogEntry[] },
): string {
  if (branch !== git.branch) return ''
  const at = git.log.findIndex(({ id }) => id === commitId)
  if (at === 0) return 'the newest commit'
  if (at > 0) return `${commits(at)} ago`
  return git.log.length >= CODE_LOG_MAX
    ? `more than ${CODE_LOG_MAX} commits ago`
    : 'not on this branch any more'
}

/** What a branch is compared with, unless the person says otherwise. */
export function baseOf({ branch, branches }: Pick<GitState, 'branch' | 'branches'>): string | null {
  const others = branches.filter((one) => one !== branch)
  return others.find((one) => one === 'main') ?? others.find((one) => one === 'master') ?? others[0] ?? null // prettier-ignore
}

export function reviewerOf(
  receivers: readonly AgentSummary[],
  last: string | null,
): AgentSummary | undefined {
  return (
    receivers.find(({ id }) => id === last) ??
    receivers.find(({ name, role }) => /review/i.test(`${name} ${role}`)) ??
    receivers[0]
  )
}

/** What a review found stands under it; the rest is what no shown review found. Each one is somewhere exactly once. */
export function findingsUnder(shown: readonly { id: string }[], comments: readonly CodeComment[]) {
  const under = new Map<string, CodeComment[]>(shown.map(({ id }) => [id, []]))
  const rest: CodeComment[] = []
  for (const one of findingsOf(comments)) (under.get(one.reviewId ?? '') ?? rest).push(one)
  return { under, rest }
}

/** An agent writes at a line by itself only in a review; whatever else it wrote answers a comment. The newest first. */
export const findingsOf = (comments: readonly CodeComment[]): CodeComment[] =>
  comments
    .filter(
      ({ by, answerTo, resolvedAt }) =>
        by.kind === 'agent' && answerTo === null && resolvedAt === null,
    ) // prettier-ignore
    .sort((a, b) => b.at.localeCompare(a.at) || a.path.localeCompare(b.path) || a.line - b.line)
