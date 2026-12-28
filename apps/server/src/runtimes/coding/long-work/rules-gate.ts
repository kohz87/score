import { holds, type FolderRulesKeeper, type Look } from './rules.ts'
import { otherAnswers } from './rules-try.ts'

export const TRY_AGAIN = 'Try the folder’s rules again'
export const ORDINARY = 'Do this as an ordinary turn'

/**
 * Before every long turn, also each round of a goal (decision 245): the rules of the folder it works in are the files that were
 * tried, and its checks are asked again and answer as they did when a person saw it. A folder nobody has tried is tried here; a
 * copy has to answer as the folder it came from. Else the person says how to go on, for as long as they take.
 */
export async function rulesGate(options: {
  rules: Pick<FolderRulesKeeper, 'read' | 'look' | 'keep' | 'differ' | 'approved'>
  folder: string
  /** The folder that this one is a copy of. */
  copyOf: string | null
  stopped: () => boolean
  /** Null: the turn is being stopped, or there is no card. */
  ask: (question: string, options: readonly string[]) => Promise<string | null>
}): Promise<'long' | 'ordinary' | 'nobody'> {
  const { rules, folder, copyOf, stopped, ask } = options
  const first = rules.read(folder).state
  let seen = rules.approved(folder) ?? (copyOf === null ? null : rules.approved(copyOf))
  let look: Look | null =
    first === 'new' || first === 'passed' || rules.approved(folder)
      ? await rules.look(folder)
      : null
  // Found out anew, just now.
  if (look) rules.differ(folder, [])
  let pressed = false
  while (!stopped()) {
    const now = rules.read(folder)
    const files = look?.moved.length ? look.moved : pressed ? [] : now.changed
    const others = look?.state === 'passed' && seen ? otherAnswers(seen, look.tried) : []
    const source = copyOf === null || holds(now) ? null : rules.read(copyOf)
    // What only the main copy's local settings name doesn't come along into a full copy.
    const lost = now.before.length === 0 && source !== null && (source.before.length > 0 || source.state === 'gone') // prettier-ignore
    const bad = look ? look.state === 'failed' : now.state === 'failed'
    const notes = (look ?? now).notes
    let why
    if (lost)
      why = `${folder} is a copy of ${copyOf}, and the checks of that folder didn’t come along. They may stand only in .claude/settings.local.json. Put them into .claude/settings.json, commit, then try again.`
    else if (now.state === 'gone')
      why = `the checks that ${folder} had are gone or switched off. Bring them back and try again. To go on without them, switch “No time limit” off and on again on the agent’s page.`
    else if (files.length > 0)
      why = `these files of the rules of ${folder} changed since they were tried: ${files.join(', ')}.`
    else if (bad)
      why = `the rules of ${folder} were tried and don’t hold. ${notes.at(-1) ?? 'They let every made-up command through.'}`
    else if (others.length > 0)
      why = `the checks of ${folder} now answer otherwise to ${others.map((one) => `“${one}”`).join(', ')} than when they were tried. If you try them again, the new answers count.`
    // Only the answers that were told count after the next press.
    if (others.length > 0 && look && !lost && files.length === 0) {
      seen = look.tried
      if (now.state === 'passed') rules.differ(folder, others)
    }
    if (why === undefined) {
      if (look && (pressed || first === 'new')) rules.keep(folder, look)
      return 'long'
    }
    // Seen on the agent's page too.
    if (look && first === 'new' && now.state === 'new' && bad) rules.keep(folder, look)
    const said = await ask(`Long work waits: ${why} An ordinary turn has a time limit.`, [
      TRY_AGAIN,
      ORDINARY,
    ])
    if (stopped()) break
    if (said === ORDINARY) return 'ordinary'
    if (said === null) return 'nobody'
    pressed = true
    look = await rules.look(folder)
  }
  return 'long'
}
