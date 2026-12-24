import type { CodingPermission, CodingRuntime } from '@score/contract'

export const permissionLabels: Record<CodingPermission, string> = {
  'read-only': 'Read only: looks at files, changes nothing',
  'workspace-write': 'Workspace write: edits files in its workspace (default)',
  full: 'Full access: no sandbox, runs anything as you',
}

/** What full access switches off in the program itself: Codex has a sandbox of its own. */
export const fullTurnsOff = (runtime: CodingRuntime): string =>
  runtime === 'claude-code' ? 'checks' : 'sandbox'

export const permissionNames: Record<CodingPermission, string> = {
  'read-only': 'Read only',
  'workspace-write': 'Workspace write',
  full: 'Full access',
}

/** What a level means. */
export const permissionMeaning: Record<CodingPermission, string> = {
  'read-only': 'Looks at files, changes nothing.',
  'workspace-write': 'Edits files in its own workspace.',
  full: 'No sandbox: runs anything as you.',
}

/** What the person accepts with a tick when they add an agent of it. */
export const accepts = (label: string): string =>
  `I accept that ${label} can read any file my account can, passwords and keys too.`
