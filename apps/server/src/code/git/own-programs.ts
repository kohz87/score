import { CODE_OWN_PROGRAMS } from '@score/contract'
import { HttpError } from '../../errors.ts'
import { gitHooks } from '../folders.ts'
import { namesPrograms } from './git-parse.ts'
import { inTurn, type GitDone, type GitFolder } from './git-run.ts'

// Whoever is sent to their own terminal leaves the box, and there Git starts what the repository's settings and hooks name
// (RT.U4-11). So each such sentence says so when there is something to say. Nothing of it is started to find that out.

const LEAVES_THE_BOX = /\bown terminal\b/

export interface OwnPrograms {
  /** Whether the repository could start programs of its own. When nobody can tell: yes. */
  has(folder: GitFolder): Promise<boolean>
  /** A sentence, with Git's own words in the lines below it, and the warning where it belongs. */
  say(folder: GitFolder, text: string): Promise<string>
  /** Whatever the work is refused with. Not in a turn of the folder: this may need one. */
  saying<T>(folder: GitFolder, work: () => Promise<T>): Promise<T>
}

export function createOwnPrograms(
  ask: (folder: GitFolder, asked: { act: 'programs' }) => Promise<GitDone>,
): OwnPrograms {
  const has: OwnPrograms['has'] = async (folder) => {
    if (await gitHooks(folder.root)) return true
    const done = await inTurn(folder, () => ask(folder, { act: 'programs' })).catch(() => null)
    return namesPrograms(done?.programs ?? null)
  }
  const say: OwnPrograms['say'] = async (folder, text) => {
    if (!LEAVES_THE_BOX.test(text) || !(await has(folder))) return text
    const [first, ...rest] = text.split('\n')
    return [`${first} ${CODE_OWN_PROGRAMS}`, ...rest].join('\n')
  }
  return {
    ...{ has, say },
    async saying(folder, work) {
      try {
        return await work()
      } catch (error) {
        if (!(error instanceof HttpError)) throw error
        const text = await say(folder, error.message)
        throw text === error.message ? error : new HttpError(error.status, error.code, text)
      }
    },
  }
}
