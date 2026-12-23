import { checkCommand } from '../domain/engine/command-check/check.ts'
import { TOO_COMPLEX } from '../domain/engine/command-check/score-patterns.ts'
import type { CommandCheck } from '../domain/engine/command-check/types.ts'

// What becomes of a line a person typed in Code (RT.U4-3): the command check of an agent's shell, and no setting beside it.
// Pure: the same line always gets the same answer.

export type LineVerdict =
  { do: 'run' } | { do: 'ask'; reasons: [string, ...string[]] } | { do: 'refuse'; note: string }

/** What an agent is told too (`gate-rules.ts`). */
export const NEVER_RUN = 'Score never runs this command.'
/** `parts` have the options of Git before the verb taken out: `git -C app push` is there as `git push`. */
const REMOTE = /^git\s+(push|pull|fetch)(?=\s|$)/

const reasonOf = (key: string): string =>
  key === TOO_COMPLEX
    ? 'Score can’t tell what all of this line does.'
    : `This is on the list of risky commands: ${key}.`

/** `check` is handed in only by tests. */
export function checkLine(line: string, check: CommandCheck = checkCommand(line)): LineVerdict {
  if (check.kind === 'blocked') return { do: 'refuse', note: NEVER_RUN }
  const verbs = check.parts.flatMap((part) => REMOTE.exec(part)?.[1] ?? [])
  if (verbs.length > 0)
    return {
      do: 'refuse',
      note: `Use ${verbs.includes('push') ? 'Push' : 'Pull'} above: this terminal has no network.`,
    }
  if (check.kind === 'clear') return { do: 'run' }
  // A match that names nothing is a broken check, and asks too.
  const [first = TOO_COMPLEX, ...others] = check.keys
  const reasons: [string, ...string[]] = [reasonOf(first), ...others.map(reasonOf)]
  if (check.partial) reasons.push('Score could read only a part of it.')
  return { do: 'ask', reasons }
}
