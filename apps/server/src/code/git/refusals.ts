import { HttpError } from '../../errors.ts'
import { wordsOf } from './git-parse.ts'
import { redactKeys } from '../../redact-keys.ts'
import type { GitAsk, GitNo } from './git-run.ts'

// Why Git didn't do it, as a person reads it (RT.U4-4).

const SENTENCES: Readonly<Record<Exclude<GitNo, 'late' | 'failed' | 'none'>, string>> = {
  changed: 'Something here was changed since you looked, so nothing was done. Look again.',
  busy: 'Git is busy in this folder. Try again in a moment.',
  conflict:
    'This file has a conflict of two versions. Ask an agent to solve it, or do it in your own terminal.',
  submodule: 'This is a repository of its own inside the folder. Code leaves it alone.',
  announced:
    'This file was moved and only its new name is known to Git. Stage it first, then you can discard it.',
  unfinished:
    'A merge or rebase isn’t finished in this folder. Ask an agent to finish it, or do it in your own terminal.',
  unseen:
    'There are staged files that can’t be shown here, so you would commit something you haven’t seen. Use your own terminal for this commit.',
  too_many:
    'More than 5,000 files are staged, and Code commits at most that many at once. Untick All until Commit works, then tick All and commit again until none is left.',
  staged:
    'Files are staged in this repository that aren’t in this list. Commit them or take them back first, in your own terminal.',
  author: 'Git doesn’t take this name or e-mail address for a commit. Change them in Settings.',
  no_branch: 'There is no branch with this name.',
  branch_exists: 'There is a branch with this name already.',
  in_the_way:
    'Switching would overwrite changes that aren’t committed, so nothing was done. Commit or discard them first.',
  elsewhere: 'This branch is open in another folder, so Git doesn’t switch to it here.',
  shallow:
    'This folder has only the newest part of the history. Get the rest in your own terminal with “git fetch --unshallow”, then try again.',
  both_changed: 'Both sides changed. Ask an agent to bring them together, then push.',
  pull_in_the_way:
    'The new commits would overwrite files that aren’t committed here, so nothing was changed. Commit or discard them first, then pull again.',
  unsaved:
    'There is work in this copy that isn’t committed, so the next job wasn’t begun. Commit or discard it first.',
  not_clean:
    'The project has files that aren’t committed, so nothing was merged. Commit or discard them first.',
  merge_conflict:
    'The project and this work changed the same lines, so nothing was changed. Ask an agent to bring them together, or do it in your own terminal.',
  merge_in_the_way:
    'The work would overwrite files in the project that Git doesn’t know, so nothing was changed. Move them away first.',
  own_commits:
    'The main branch of this copy has commits that the project’s main branch doesn’t have, so the next job wasn’t begun. Ask an agent to put them on a branch of their own first.',
  too_large: 'This is too large for Git in Code, so nothing was done. Use your own terminal.',
  no_box: 'The Docker sandbox didn’t start, so nothing was done. Try again.',
}
const READS: readonly GitAsk['act'][] = [
  'state',
  'diff',
  'copy',
  'pack',
  'aim',
  'branchTip',
  'compare',
  'texts',
  'executable',
  'programs',
  'work',
  'lost',
  'unmerged',
  'about',
]

/** `git_unclear`: a part may have been done. `said`: Git's own words, or an agent's. */
export function refusalOf(outcome: GitNo, said: string, act: GitAsk['act']): HttpError {
  if (outcome === 'none')
    return new HttpError(404, 'not_found', 'There are no changes in this file any more.')
  if (outcome === 'too_large' && act === 'copy')
    return new HttpError(
      ...([409, 'conflict'] as const),
      'These changes are too large to keep a copy of, so Score didn’t discard them.',
    )
  if (outcome !== 'late' && outcome !== 'failed')
    return new HttpError(409, 'conflict', SENTENCES[outcome])
  const words = redactKeys(wordsOf(said, 300))
  const why =
    outcome === 'late'
      ? 'Git took too long and was stopped.'
      : words === ''
        ? 'Git couldn’t do this.'
        : `Git couldn’t do this. It said: “${words}”`
  return READS.includes(act)
    ? new HttpError(502, 'git_failed', why)
    : new HttpError(502, 'git_unclear', `${why} A part of it may be done. Look again.`)
}
