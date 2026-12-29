import type { GoalGit } from '@score/contract'
import type { About, InCopy } from './copy-git.ts'

// What the person is told of a copy (decision 239).

export const MOVED =
  'This copy was made from another folder than the one this chat works in now, so the next job wasn’t begun. Remove the copy, then start again.'
/** The next goal of a chat that got another folder. */
export const REPLACED =
  'The project folder or its main branch is another one than before, so this goal has a new copy. The old copy is kept, and can be removed from the card of the goal before.'
export const SOURCE_GONE =
  'The folder that this copy was made from isn’t there any more, so Score can’t tell what is merged.'
export const NOT_THERE =
  'The folder of this copy isn’t there any more, or it is a link now. Remove the copy from the list, then start again.'
/** Why a goal can't begin in its folder yet, and what to do; null: it can (decision 258). */
export function gitWords(git: GoalGit): string | null {
  if (git.state === 'cant') return git.why
  if (git.state === 'none')
    return 'This folder has no Git yet, and a goal needs it to work in a copy. Press “Set up Git here” first.'
  if (git.state === 'empty')
    return 'Nothing is saved in the Git of this folder yet, and a goal needs a first version to work in a copy. Press “Set up Git here” first.'
  return null
}
export const AWAY =
  'Score’s folder for copies isn’t there right now, so nothing was done. Perhaps its disk isn’t connected.'

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Null: everything in the project is committed. */
export const uncommittedNote = (n: number): string | null =>
  n === 0
    ? null
    : `${count(n, 'file in the project isn’t', 'files in the project aren’t')} committed, so the copy doesn’t have ${n === 1 ? 'that change' : 'those changes'}. In the project they stay as they are.`

const HISTORY = 'The copy has the whole history of the main branch.'

/** `about` null: Git couldn't tell in time, and then only what is always true is said. */
export function notesOf(uncommitted: number, main: string, about: About | null): string[] {
  const open = uncommittedNote(uncommitted)
  const notes = open === null ? [] : [open]
  if (about === null)
    return [
      ...notes,
      `${HISTORY} A file that was committed once is in it, even when Git ignores it now. Score couldn’t check whether there are any, whether there are newer commits at the remote, or whether large files are kept with Git LFS.`,
    ]
  const { behind, lfs, once, names, unsure } = about
  if (behind > 0)
    notes.push(
      `The project’s ${main} branch is ${count(behind, 'commit', 'commits')} behind the remote, as of the last fetch. The copy begins without ${behind === 1 ? 'it' : 'them'}. Pull in the project first if you want ${behind === 1 ? 'it' : 'them'}.`,
    )
  if (lfs)
    notes.push(
      'This project keeps large files with Git LFS. In the copy they are short texts that only name the real files.',
    )
  if (once > 0) {
    const first =
      names.length === 0 ? '' : `: ${names.join(', ')}${once > names.length ? ' and more' : ''}`
    notes.push(
      `${HISTORY} ${once === 1 ? 'One file' : `${once} files`} that Git ignores now ${once === 1 ? 'was committed once and is' : 'were committed once and are'} in it${first}. If a secret was in ${once === 1 ? 'it' : 'them'}, the agent can read it there.`,
    )
  }
  if (unsure > 0)
    notes.push(
      `${HISTORY} Score couldn’t tell whether Git ignores ${count(unsure, 'file', 'files')} in it now. If a secret was ever committed, the agent can read it there.`,
    )
  return notes
}

/** Why a copy couldn't be looked into, and what that means for Remove. */
export const notLooked = (why: string): string =>
  `${why} Score couldn’t look for work in it, so all that is only there would be lost for good.`

const many = new Intl.NumberFormat('en')
const NAME_MAX = 80
/** Any name can stand in a sentence: a long one by its end, and no sign that breaks lines or can't be seen. */
function shownName(name: string): string {
  const said = [...name.replace(/\p{C}/gu, ' ')]
  return `“${said.length > NAME_MAX ? `…${said.slice(1 - NAME_MAX).join('')}` : said.join('')}”`
}
function ignoredWords({ count: n, names, more }: InCopy['ignored']): string {
  const said = names.map(shownName)
  const others = n - names.length
  const last = others > 0 ? `${many.format(others)} more` : said.pop()
  const list = said.length > 0 ? `${said.join(', ')} and ${last}` : last
  return `${more ? 'more than ' : ''}${many.format(n)} ${n === 1 ? 'file' : 'files'} that Git ignores: ${list}`
}

/** Null: nothing would be lost. `unmerged`: branches, tags, stashes and the like. */
export function lostWords({
  files,
  unmerged,
  worktrees,
  ignored,
}: Pick<InCopy, 'files' | 'worktrees' | 'ignored'> & { unmerged: number }): string | null {
  const what = [
    [files, 'file that isn’t committed', 'files that aren’t committed'],
    [unmerged, 'branch or stash that isn’t merged', 'branches or stashes that aren’t merged'],
    [worktrees, 'worktree that Score can’t look into', 'worktrees that Score can’t look into'],
  ] as const
  const said = what.flatMap(([n, one, many]) => (n > 0 ? [count(n, one, many)] : []))
  // The last, for a list of names follows.
  if (ignored.count > 0) said.push(ignoredWords(ignored))
  if (said.length === 0) return null
  const list = said.length > 1 ? `${said.slice(0, -1).join(', ')} and ${said.at(-1)}` : said[0]!
  return `This copy still has ${list}. It would be lost for good.`
}

/** An agent committed what never may be. */
export const broughtWords = (names: readonly string[]): string =>
  `What was only brought along for a goal is in this one’s commits: ${names.join(', ')}. It has to leave every commit since the goal’s start before the work can be merged or pushed.`

/** Why the work of a goal can't be committed as its copy is now. */
export function troubleWords(
  kind: 'unfinished' | 'moved' | 'committed' | 'copied' | 'inside',
  branch: string,
  names: readonly string[],
): string {
  if (kind === 'unfinished') return 'A merge or rebase isn’t finished in the goal’s copy.'
  if (kind === 'moved') return `The goal’s copy isn’t on its branch ${branch} any more.`
  if (kind === 'committed') return broughtWords(names)
  if (kind === 'copied')
    return `${names.join(', ') || 'A file'} ${names.length > 1 ? 'have' : 'has'} the text of a file that was only brought along for a goal, so Score doesn’t commit it.`
  const one = names.length === 1
  return `${names.join(', ') || 'A folder'} ${one || names.length === 0 ? 'is a repository of its own' : 'are repositories of their own'} inside the goal’s copy, so ${one || names.length === 0 ? 'its files' : 'their files'} can’t be committed.`
}

/** What an earlier goal left open. */
export const keptNote = (branches: readonly string[]): string | null =>
  branches.length === 0
    ? null
    : `Something was still open in this copy from before. It is kept there on ${branches.length === 1 ? 'the branch' : 'the branches'} ${branches.join(' and ')}, and this goal begins without it.`
