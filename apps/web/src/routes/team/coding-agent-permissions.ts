import type { CodingPermission, CodingRuntime } from '@score/contract'

export const permissionLabels: Record<CodingPermission, string> = {
  'read-only': 'Read only: looks at files, changes nothing',
  'workspace-write': 'Workspace write: edits files in its workspace (default)',
  full: 'Full access: no sandbox, runs anything as you',
}

/** What full access switches off in the program itself: Codex and Antigravity have a sandbox of their own. */
export const fullTurnsOff = (runtime: CodingRuntime): string =>
  runtime === 'claude-code' ? 'checks' : 'sandbox'

/** What a level can't do in one program, said where the level is chosen. */
export const levelLimit = (runtime: CodingRuntime, permission: CodingPermission): string | null =>
  runtime === 'antigravity' && permission === 'workspace-write'
    ? 'Antigravity can’t run shell commands at this level (no tests or builds); use Full access for that.'
    : null

/** The short name used in "not verified for agy yet". */
export const shortNames: Partial<Record<CodingRuntime, string>> = { antigravity: 'agy' }

export const permissionNames: Record<CodingPermission, string> = {
  'read-only': 'Read only',
  'workspace-write': 'Workspace write',
  full: 'Full access',
}

export const permissionMeaning: Record<CodingPermission, string> = {
  'read-only': 'Looks at files, changes nothing.',
  'workspace-write': 'Edits files in its own workspace.',
  full: 'No sandbox: runs anything as you.',
}
