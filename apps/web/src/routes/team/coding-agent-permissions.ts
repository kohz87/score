import type { CodingPermission, CodingRuntime } from '@score/contract'

const permissionLabels: Record<CodingPermission, string> = {
  'read-only': 'Read only: looks at files, changes nothing',
  'workspace-write': 'Workspace write: edits files in its workspace (default)',
  full: 'Full access: no sandbox, runs anything as you',
}

/** What full access switches off in the program itself: Codex has a sandbox of its own. */
export const fullTurnsOff = (runtime: CodingRuntime): string =>
  runtime === 'claude-code' ? 'checks' : 'sandbox'

/** The short name used in "not verified for agy yet". */
export const shortNames: Partial<Record<CodingRuntime, string>> = { antigravity: 'agy' }

export const permissionNames: Record<CodingPermission, string> = {
  'read-only': 'Read only',
  'workspace-write': 'Workspace write',
  full: 'Full access',
}

const permissionMeaning: Record<CodingPermission, string> = {
  'read-only': 'Looks at files, changes nothing.',
  'workspace-write': 'Edits files in its own workspace.',
  full: 'No sandbox: runs anything as you.',
}

/** A program that runs only inside Score's own lock (RT.CC-4) has no full access. An agent from before may still hold it. */
const LOCKED: Partial<
  Record<CodingRuntime, { levels: Record<CodingPermission, string>; accepts: string }>
> = {
  antigravity: {
    levels: {
      'read-only': 'Reads its folder. Can’t change anything.',
      'workspace-write': 'Changes files in its folder. Runs no commands.',
      full: 'Not offered any more, so it doesn’t start. Choose another level.',
    },
    accepts:
      'can use the network and its own Google sign-in, and that what it reads in its folder goes to Google.',
  },
}

/** Whether Score has this level for this program at all. */
export const offersLevel = (runtime: CodingRuntime, level: CodingPermission): boolean =>
  level !== 'full' || !LOCKED[runtime]

/** What a level means for one program. */
export const levelMeaning = (runtime: CodingRuntime, level: CodingPermission): string =>
  LOCKED[runtime]?.levels[level] ?? permissionMeaning[level]

/** One line of the list a level is picked from. */
export const levelLabel = (runtime: CodingRuntime, level: CodingPermission): string =>
  LOCKED[runtime]
    ? `${permissionNames[level]}: ${levelMeaning(runtime, level)}`
    : permissionLabels[level]

/** The levels to pick from. One that Score no longer has is shown only to the agent that still holds it. */
export const levelsOf = (runtime: CodingRuntime, current: CodingPermission): CodingPermission[] =>
  (Object.keys(permissionNames) as CodingPermission[]).filter(
    (level) => offersLevel(runtime, level) || level === current,
  )

/** What the person accepts with a tick when they add an agent of it. */
export const accepts = (runtime: CodingRuntime, label: string): string =>
  `I accept that ${label} ${LOCKED[runtime]?.accepts ?? 'can read any file my account can, passwords and keys too.'}`
