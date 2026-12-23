import type { CodingPermission, CodingRuntime } from '@score/contract'
import {
  fullTurnsOff,
  levelLabel,
  levelsOf,
  offersLevel,
  shortNames,
} from './coding-agent-permissions.ts'

/** What the chosen CLI can read, in two short lines, stated where the person chooses (7.2 review #1a; owner 2026-10-11). */
export function ReadAccessWarning({
  runtime,
  brief = false,
}: {
  runtime: CodingRuntime
  /** Only what the CLI can read: the agent's page shows the "follow instructions" line where it is edited. */
  brief?: boolean
}) {
  const reach =
    runtime === 'claude-code'
      ? 'Claude Code can read files outside its workspace, but Score blocks your Hermes, Score and SSH folders and .env files.'
      : runtime === 'codex'
        ? 'Codex can read every file your user can, including the settings and keys of other programs. Score can’t block that.'
        : runtime === 'antigravity'
          ? 'Score locks Antigravity into its folder: it sees no other file of yours. It can still use the network and its own Google sign-in.'
          : 'This agent runs as your user.'
  return (
    <div className="team-muted-strong coding-reach" role="note" data-protected="any">
      <p>{reach}</p>
      {!brief && (
        <p>
          Coding agents follow instructions they find in files and messages, so connect only
          workspaces and rooms you trust.
        </p>
      )}
    </div>
  )
}

export function PermissionPicker({
  value,
  onChange,
  name,
  runtime,
  unverified,
}: {
  value: CodingPermission
  onChange: (value: CodingPermission) => void
  name: string
  runtime: CodingRuntime
  /** Levels Score has not live-verified for this CLI: shown, but not selectable. */
  unverified: readonly CodingPermission[]
}) {
  return (
    <fieldset className="team-coding-permission" data-protected="any">
      <legend>Permission</legend>
      {levelsOf(runtime, value).map((level) => (
        <label key={level}>
          <input
            type="radio"
            name={name}
            checked={value === level}
            disabled={unverified.includes(level) && value !== level}
            onChange={() => onChange(level)}
          />{' '}
          {levelLabel(runtime, level)}
          {unverified.includes(level) && offersLevel(runtime, level) && (
            <span className="team-muted">
              {' '}
              (not verified for {shortNames[runtime] ?? runtime} yet)
            </span>
          )}
        </label>
      ))}
      {value === 'full' && offersLevel(runtime, value) && (
        <p role="alert" className="team-muted-strong">
          Full access turns the CLI’s own {fullTurnsOff(runtime)} off. Anything it is told to do
          runs as your user. You will be asked for the security password.
        </p>
      )}
    </fieldset>
  )
}
