import { HttpError } from '../../errors.ts'
import type { Sandbox } from '../../runtimes/score/tools/sandbox.ts'
import type { OpenFolder } from '../folders.ts'
import type { ReviewGit } from '../reviews.ts'
import { diffText, nameOf, wordsOf } from './git-parse.ts'
import type { GitRows } from './git-rows.ts'
import { createGitAsk, inTurn, type GitAsk, type GitDone } from './git-run.ts'
import { isBranch, isId } from './refs.ts'

// What "Ask reviewer" needs of Git (RT.U4-9), all of it in the box: `reviews.ts` says what for.

/** A name that isn't text is still named, with a mark for what can't be read, and its path can't be asked for again. */
const shownName = (latin1: string): string => nameOf(latin1) ?? (wordsOf(latin1, 4096) || '\uFFFD')

/** A path of the commit. Git takes one in a line, reads `./` and `../` as from the folder, and ends at one that leads out. */
const isPath = (path: string): boolean =>
  !/[\n\0]/.test(path) && path.split('/').every((part) => !['', '.', '..'].includes(part))

export function createReviewGit(deps: {
  sandbox: Pick<Sandbox, 'run'>
  rows: GitRows
  sleep(ms: number): Promise<unknown>
}): ReviewGit {
  const ask = createGitAsk(deps)
  const asked = ({ ref, root, key }: OpenFolder, what: GitAsk): Promise<GitDone> => {
    const folder = { ref, root, key }
    return inTurn(folder, () => ask(folder, what))
  }
  return {
    async tip(folder, branch) {
      if (!isBranch(branch)) return null
      const { id } = await asked(folder, { act: 'branchTip', branch })
      return id !== undefined && isId(id) ? id : null
    },
    async changes(folder, base, commitId) {
      if (!isBranch(base) || !isId(commitId)) return null
      const { changes } = await asked(folder, { act: 'compare', base, id: commitId })
      return (
        changes?.map(({ path, from, text }) => ({
          ...{ path: shownName(path), diff: text === null ? null : diffText(text) },
          ...(from !== null && { from: shownName(from) }),
        })) ?? null
      )
    },
    async filesAt(folder, commitId, wanted) {
      if (!isId(commitId)) throw new HttpError(400, 'bad_request', 'This isn’t the id of a commit.')
      const paths = [...new Set(wanted)].filter(isPath)
      if (paths.length === 0) return new Map()
      const { texts = [] } = await asked(folder, { act: 'texts', id: commitId, paths })
      return new Map(
        texts
          .filter(({ path }) => paths.includes(path))
          .map(({ path, text }) => [path, Buffer.from(text, 'latin1').toString('utf8')]),
      )
    },
  }
}
