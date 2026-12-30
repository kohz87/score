import type { CodingPermission, CodingRuntime } from '@score/contract'

/** Claude Code asks the person before what it may not do alone (RT.CC-11). Codex has a sandbox of its own and asks nothing. */
const asksFirst = (runtime: CodingRuntime): boolean => runtime === 'claude-code'

/** Claude Code reads the settings of the person and of the folder, and what they allow never becomes a question. */
const UNLESS = 'unless it only reads or Claude Code’s own settings, yours or the folder’s, allow it'

/** The levels in the order they are offered, each with what it means. */
export const permissionLabels = (runtime: CodingRuntime): Record<CodingPermission, string> => ({
  'read-only': 'Read only: looks at files, changes nothing',
  'workspace-write': asksFirst(runtime)
    ? `Workspace write: edits files in its folder, runs commands in a closed box where it can, asks you before anything else, ${UNLESS} (default)`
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
export const permissionMeaning = (
  level: CodingPermission,
  runtime: CodingRuntime,
  /** Its page has the choice where its commands run, which says the rest (decision 266). */
  choice = false,
): string =>
  ({
    'read-only': 'Looks at files, changes nothing.',
    'workspace-write': asksFirst(runtime)
      ? choice
        ? 'Edits files in its folder. How its commands run is set below.'
        : `Edits files in its folder and runs commands in a closed box where it can. Asks you before anything else, ${UNLESS}.`
      : 'Edits files in its own workspace.',
    full: 'No sandbox: runs anything as you.',
  })[level]

/** What the person accepts with a tick when they add an agent of it. */
export const accepts = (label: string): string =>
  `I accept that ${label} can read any file my account can, passwords and keys too.`
