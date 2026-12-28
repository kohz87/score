import type { FolderRules } from '@score/contract'
import { changedFiles } from './rules-files.ts'
import { holds, type FolderRulesKeeper, type Look } from './rules.ts'
import { otherAnswers } from './rules-try.ts'

export const TRY_AGAIN = 'Try the folder’s rules again'
export const ORDINARY = 'Do this as an ordinary turn'

const NAMED = 8
/** What Score can say of these checks, and what it can't. */
export function watchedWords({ watched, watchedMore }: FolderRules): string {
  if (watched.length === 0) return ''
  const more = watched.length - NAMED + watchedMore
  const names = `${watched.slice(0, NAMED).join(', ')}${more > 0 ? ` and ${more} more` : ''}`
  return ` Score watches these files: ${names}. It can’t see what else the checks read.`
}

/**
 * Before every long turn, also each round of a goal (decision 245): the rules of the folder it works in are the files that were
 * tried, and its checks are asked again and answer as they did when a person saw it. First the files are compared: a check that
 * isn't the one the person saw is never run before they say so. A folder nobody has tried is tried here; a copy has to have the
 * checks of the folder it came from. Else the person says how to go on, for as long as they take.
 */
export async function rulesGate(options: {
  rules: Pick<
    FolderRulesKeeper,
    'read' | 'look' | 'keep' | 'differ' | 'approved' | 'files' | 'changedFrom'
  >
  folder: string
  /** The folder that this one is a copy of. */
  copyOf: string | null
  stopped: () => boolean
  /** Ends a try at once. */
  signal?: AbortSignal
  /** Null: the turn is being stopped, or there is no card. */
  ask: (question: string, options: readonly string[]) => Promise<string | null>
}): Promise<'long' | 'ordinary' | 'nobody'> {
  const { rules, folder, copyOf, stopped, signal, ask } = options
  const till = signal ? { signal } : {}
  let seen = rules.approved(folder) ?? (copyOf === null ? null : rules.approved(copyOf))
  /** The files that the person was told of, once they have pressed. */
  let agreed: Record<string, string> | null = null
  while (!stopped()) {
    const now = rules.read(folder)
    let told = rules.files(folder)
    let files = rules.changedFrom(folder, copyOf)
    // What came after they were told needs a yes of its own; back as it was when tried it needs none.
    if (agreed && files.length > 0) files = changedFiles(agreed, told)
    const source = copyOf === null || holds(now) ? null : rules.read(copyOf)
    // What only the main copy's local settings name doesn't come along into a full copy.
    const lost = now.before.length === 0 && source !== null && (source.before.length > 0 || source.state === 'gone') // prettier-ignore
    const gone = now.state === 'gone'
    const failed = now.state === 'failed' && agreed === null
    if (now.state === 'none' && files.length === 0 && !lost) return 'long'

    let look: Look | null = null
    if (!lost && !gone && !failed && files.length === 0) {
      look = await rules.look(folder, { ...till, seen: agreed ? null : seen })
      // All that is different is told at once.
      if (look && !agreed && seen && !look.moved.length && otherAnswers(seen, look.tried).length)
        look = await rules.look(folder, till)
      if (look === null) break
      ;({ files: told, moved: files } = look)
    }
    const others = look && seen && files.length === 0 ? otherAnswers(seen, look.tried) : []
    if (look) rules.differ(folder, others)
    let why
    if (lost)
      why = `${folder} is a copy of ${copyOf}, and the checks of that folder didn’t come along. They may stand only in .claude/settings.local.json. Put them into .claude/settings.json, commit, then try again.`
    else if (gone)
      why = `the checks that ${folder} had are gone or switched off. Bring them back and try again. To go on without them, switch “No time limit” off and on again on the agent’s page.`
    else if (files.length > 0)
      why = `these files of the rules of ${folder} changed since they were tried: ${files.join(', ')}.${look ? '' : ' The changed checks haven’t run.'}`
    else if (failed || look?.state === 'failed')
      why = `the rules of ${folder} were tried and don’t hold. ${(look ?? now).notes.at(-1) ?? 'They let every made-up command through.'}`
    else if (others.length > 0)
      why = `the checks of ${folder} now answer otherwise to ${others.map((one) => `“${one}”`).join(', ')} than when they were tried. If you try them again, the new answers count.`
    if (look && why === undefined) {
      if (agreed || now.state === 'new') rules.keep(folder, look)
      return 'long'
    }
    // Only the answers that were told count after the next press.
    if (look?.state === 'passed' && others.length > 0) seen = look.tried
    // Seen on the agent's page too.
    if (look?.state === 'failed' && now.state === 'new') rules.keep(folder, look)
    const known = lost || gone ? '' : watchedWords(now)
    const said = await ask(`Long work waits: ${why}${known} An ordinary turn has a time limit.`, [
      TRY_AGAIN,
      ORDINARY,
    ])
    if (stopped()) break
    if (said === ORDINARY) return 'ordinary'
    if (said === null) return 'nobody'
    agreed = told
  }
  return 'long'
}
