import fs from 'node:fs'
import path from 'node:path'
import { FIRST, ownPlace } from '../../../src/code/copies/copy-place.ts'
import { BOX_SCRIPT } from '../../../src/code/git/box-program.ts'
import { createGitRun } from '../../../src/code/git/git-run.ts'
import {
  createGitSetup,
  type GitSetup,
  type GitSetupDeps,
} from '../../../src/code/git-setup/git-setup.ts'
import { createBox, gitIn, NO_ROWS, type Box } from '../git/helpers.ts'
import { AGENT, place } from '../helpers.ts'

/** builder's own folder, without Git, on a real disk and with real Git; only Docker is left out. */
export function newFolder(deps: Partial<GitSetupDeps> = {}) {
  const at = place()
  const box = createBox(at.policy)
  const errors: unknown[] = []
  /** What the box's program gets in front of it, and whether this Score still runs. */
  const next: { prelude: string | null; isDead: () => boolean } = {
    ...{ prelude: null, isDead: () => false },
  }
  const sandbox: Pick<Box, 'run'> = {
    run(request) {
      const { prelude } = next
      if (next.isDead()) return Promise.reject(new Error('dead'))
      if (prelude === null || request.program.kind !== 'program') return box.run(request)
      const args = request.program.args.map((arg) => (arg === BOX_SCRIPT ? prelude + arg : arg))
      return box.run({ ...request, program: { ...request.program, args: args as [string] } })
    },
  }
  const all: GitSetupDeps = {
    folders: at.folders,
    run: createGitRun({ sandbox, rows: NO_ROWS }),
    isMade: async () => false,
    author: () => null,
    places: { home: at.home },
    home: path.join(at.home, '.score'),
    workPlace: () => ownPlace(path.join(at.home, 'workspaces'), FIRST, at.policy),
    onError: (error) => void errors.push(error),
    ...deps,
  }
  const setup = createGitSetup(all)
  const root = at.own
  const put = (name: string, text: string | Buffer = `${name}\n`) => {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
    fs.writeFileSync(path.join(root, name), text)
  }
  return {
    ...{ at, box, errors, setup, root, put, next },
    /** The same Score, started again. */
    again: (): GitSetup => createGitSetup(all),
    /** Another Score on the same computer, with data of its own. It waits for none of the first. */
    otherScore: (name: string): GitSetup =>
      createGitSetup({
        ...all,
        home: path.join(at.home, name),
        folders: {
          openFolder: async (ref) => ({ ...(await at.folders.openFolder(ref)), key: name }),
        },
      }),
    git: (...args: string[]) => gitIn(root, args),
    /** The person's press on what the window shows now, after these choices. */
    async press(of: { save?: string[]; leave?: string[] } = {}) {
      const choices = { save: new Set(of.save), leave: new Set(of.leave) }
      return setup.setUp(AGENT, (await setup.look(AGENT, choices)).seen, choices)
    },
    /** Every name of the first version. */
    saved: () =>
      gitIn(root, ['ls-tree', '-r', '-z', '--name-only', 'HEAD']).split('\0').filter(Boolean),
    /** For the next run of a property. */
    clear() {
      for (const name of fs.readdirSync(root))
        fs.rmSync(path.join(root, name), { recursive: true, force: true })
    },
    hasGit: () => fs.existsSync(path.join(root, '.git')),
  }
}
/** Made up, and in parts, so that nothing takes this file for one with a key. */
export const KEY = ['gh', 'p_', 'aB3dE6gH9jK2mN5pQ8sT1vW4yZ7bC0dF3hJ6'].join('')
