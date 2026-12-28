import { existsSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { BoxPlan } from '../connector-programs/box-start.ts'
import { DEFAULT_PATH, type Confinement } from '../runtimes/confine/args.ts'
import { isInside } from '../workspace/policy.ts'

// What an app sees in its box (decision 249): the system, Node with npm, the goal's copy and a folder of its own that is deleted
// afterwards. No network, nothing of the person's home, and no other copy.

export const APP_IN_BOX = fileURLToPath(new URL('./box/app.mjs', import.meta.url))

export interface AppPlan {
  copy: string
  own: string
  way: string
  socket: string
  argv: readonly string[]
  port: number
}

/** npm lies beside Node, and only its own folder is shown. */
function npmBeside(node: string): string[] {
  const modules = join(dirname(node), '..', 'lib', 'node_modules')
  return existsSync(join(modules, 'npm')) ? [realpathSync(modules)] : []
}

export function appConfinement(plan: AppPlan, node: string): Confinement {
  const { copy, own, way, socket, argv, port } = plan
  const inside = {
    ...{ file: argv[0]!, args: argv.slice(1), cwd: copy, port, socket },
    env: {
      PATH: [join(copy, 'node_modules', '.bin'), dirname(node), DEFAULT_PATH].join(':'),
      ...{ HOME: own, TMPDIR: '/tmp', LANG: 'C.UTF-8', PORT: String(port) },
      // It must not try to show itself: it has no screen.
      BROWSER: 'none',
    },
  }
  const shown = [dirname(node), ...npmBeside(node), dirname(APP_IN_BOX), way]
  return {
    program: node,
    args: [APP_IN_BOX, JSON.stringify(inside)],
    programFolders: [...new Set(shown)].filter((path) => !isInside('/usr', path)),
    writableFolders: [own],
    workspace: copy,
    workspaceWritable: true,
    network: false,
    resolvConf: null,
    home: '/home/app',
    env: { PATH: DEFAULT_PATH, LANG: 'C.UTF-8' },
  }
}

/** For `startProgram`: all it takes of a plan when the confinement is given. */
export const planOf = (
  id: string,
  { way, socket, own }: AppPlan,
  values: BoxPlan['values'],
): BoxPlan => ({
  ...{
    id,
    own,
    values,
    place: { way, socket },
    args: [],
    code: null,
    internet: false,
    folders: [],
  },
  starts: { with: 'itself', file: null },
})
