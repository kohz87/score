import type { CodingPermission, CodingRuntime } from '@score/contract'

/** Claude Code asks the person before what it may not do alone (RT.CC-11). Codex has a sandbox of its own and asks nothing. */
const asksFirst = (runtime: CodingRuntime): boolean => runtime === 'claude-code'

/** The levels in the order they are offered, each with what it means. */
export const permissionLabels = (runtime: CodingRuntime): Record<CodingPermission, string> => ({
  'read-only': 'Read only: looks at files, changes nothing',
  'workspace-write': asksFirst(runtime)
    ? 'Workspace write: edits files in its folder, asks you before anything else (default)'
    : 'Workspace write: edits files in its workspace (default)',
  full: 'Full access: no sandbox, runs anything as you',
})

/** What full access switches off in the program itself. */
export const fullTurnsOff = (runtime: CodingRuntime): string =>
  asksFirst(runtime) ? 'checks' : 'sandbox'

export const permissionNames: Record<CodingPermission, string> = {
  'read-only': 'Read only',
  'workspace-write': 'Workspace write',
  full: 'Full access',
}

/** What a level means. */
export const permissionMeaning = (level: CodingPermission, runtime: CodingRuntime): string =>
  ({
    'read-only': 'Looks at files, changes nothing.',
    'workspace-write': asksFirst(runtime)
      ? 'Edits files in its folder. Asks you before anything else.'
      : 'Edits files in its own workspace.',
    full: 'No sandbox: runs anything as you.',
  })[level]

/** What the person accepts with a tick when they add an agent of it. */
export const accepts = (label: string): string =>
  `I accept that ${label} can read any file my account can, passwords and keys too.`
