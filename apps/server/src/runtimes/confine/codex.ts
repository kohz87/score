import { basename, dirname } from 'node:path'
import { realResolvConf, type Confinement } from './args.ts'

// What Codex would see inside the sandbox (RT-runtime 5.3): its program, its login folder, the workspace, the network.
// Only `scripts/codex-confinement-checks.ts` uses it so far. RT.R2-11 part B starts real turns with it, if the owner's
// three checks pass.

export interface CodexPlace {
  /** The native program (`CliLocator.nativeCommand`), as its own real path. */
  program: string
  args: readonly string[]
  workspace: string
  readOnly: boolean
  /** `$CODEX_HOME` or `~/.codex`, as its own real path. Writable: Codex renews its sign-in there. */
  login: string
  home: string
  /** What `buildChildEnv` returned. */
  env: Readonly<Record<string, string>>
}

/**
 * The folder to show for a program: its release, when it lies in the `bin` of one (its helpers are beside it), else only
 * the folder it is in. Never the parent of just any `bin`: that of `~/.local/bin` holds far more than a program.
 */
export function programFolder(program: string): string {
  const folder = dirname(program)
  const release = dirname(folder)
  return basename(folder) === 'bin' && ['releases', 'vendor'].includes(basename(dirname(release)))
    ? release
    : folder
}

/** Variables that name a folder which doesn't exist inside. */
const OUTSIDE = new Set(['TMPDIR', 'XDG_RUNTIME_DIR'])

export function codexConfinement(place: CodexPlace): Confinement {
  const env = Object.fromEntries(Object.entries(place.env).filter(([name]) => !OUTSIDE.has(name)))
  return {
    program: place.program,
    args: place.args,
    programFolders: [programFolder(place.program)],
    workspace: place.workspace,
    workspaceWritable: !place.readOnly,
    writableFolders: [place.login],
    network: true,
    resolvConf: realResolvConf(),
    home: place.home,
    env: { ...env, CODEX_HOME: place.login },
  }
}
