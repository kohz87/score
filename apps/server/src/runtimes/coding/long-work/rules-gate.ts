import type { FolderRules } from '@score/contract'
import { holds, type FolderRulesKeeper } from './rules.ts'

export const TRY_AGAIN = 'Try the folder’s rules again'
export const ORDINARY = 'Do this as an ordinary turn'

/**
 * Before a long turn (decision 245): the rules of the folder it works in were tried with the files of now, and held. A folder
 * nobody has tried is tried here. When they don't hold, the person says how to go on, for as long as they take.
 */
export async function rulesGate(options: {
  rules: Pick<FolderRulesKeeper, 'read' | 'try'>
  folder: string
  /** The folder that this one is a copy of. */
  copyOf: string | null
  stopped: () => boolean
  /** Null: the turn is being stopped, or there is no card. */
  ask: (question: string, options: readonly string[]) => Promise<string | null>
}): Promise<'long' | 'ordinary' | 'nobody'> {
  const { rules, folder, copyOf, stopped, ask } = options
  let now: FolderRules = rules.read(folder)
  if (now.state === 'new') now = await rules.try(folder)
  while (!stopped()) {
    // What only the main copy's local settings name doesn't come along into a full copy.
    const lost = now.state === 'none' && copyOf !== null && rules.read(copyOf).before.length > 0
    if (holds(now) && !lost) return 'long'
    const why = lost
      ? `${folder} is a copy of ${copyOf}, and the checks of that folder didn’t come along. They may stand only in .claude/settings.local.json. Put them into .claude/settings.json, commit, then try again.`
      : now.state === 'changed'
        ? `these files of the rules of ${folder} changed since they were tried: ${now.changed.join(', ')}.`
        : `the rules of ${folder} were tried and don’t hold. ${now.notes.at(-1) ?? 'They let every made-up command through.'}`
    const said = await ask(`Long work waits: ${why} An ordinary turn has a time limit.`, [
      TRY_AGAIN,
      ORDINARY,
    ])
    if (stopped()) break
    if (said === ORDINARY) return 'ordinary'
    if (said === null) return 'nobody'
    now = await rules.try(folder)
  }
  return 'long'
}
