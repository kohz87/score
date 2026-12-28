import type { FolderRules, LongWorkSettings } from '@score/contract'
import { agoWords } from '../repeating/schedule-words.ts'

// The words of the Long work card and its windows (decision 245).

export const GONE = 'This agent is gone. It was removed.'
/** The page shows the agent, so it wasn't removed: a Score that runs an older version than its pages says the same. */
export const UNREAD = 'Couldn’t load this. Load the page again.'

export type RulesNow = FolderRules['state'] | 'trying'

/** The row's value: short, so the card keeps its size. */
export const RULES_WORD: Record<RulesNow, string> = {
  new: 'not tried',
  trying: 'trying…',
  passed: 'passed',
  failed: 'failed',
  none: 'no rules',
  changed: 'changed',
  gone: 'gone',
}
/** Long work may go on with these. */
export const rulesAllow = (state: RulesNow) => state === 'passed' || state === 'none'

export const HONEST =
  'An allowed command can do anything you can. The agent can change the code it runs, so this also allows what the agent writes.'
/** Of a program that isn't on Score's own list of known ones. */
export const UNKNOWN = 'Score doesn’t know this program, so it can’t tell what it does.'

const WHY_PAUSED: Record<RulesNow, string> = {
  new: 'Try this folder’s rules first.',
  trying: 'The folder’s rules are being tried.',
  changed: 'This folder’s rules changed. Try them again.',
  failed: 'This folder’s checks don’t work.',
  passed: '',
  none: '',
  gone: 'The checks this folder had are gone.',
}
/** On a phone the card only says how it is. */
export function phoneWords(
  { on, paused, commands }: Pick<LongWorkSettings, 'on' | 'paused' | 'commands'>,
  rules: RulesNow,
): { value: 'On' | 'Off' | 'Paused'; says: string } {
  if (!on) return { value: 'Off', says: 'It stops after 30 minutes and asks before most commands.' }
  if (paused) return { value: 'Paused', says: WHY_PAUSED[rules] }
  const some = commands.length === 1 ? '1 command' : `${commands.length || 'no'} commands`
  return { value: 'On', says: `No time limit. It may run ${some} without asking.` }
}

export const usedWords = (usedAt: string | null, now = new Date()) =>
  usedAt === null ? 'Not used yet' : `Used ${agoWords(new Date(usedAt), now)}`

export function triedWords({ state, triedAt }: FolderRules, now = new Date()): string {
  if (state === 'changed') return 'Changed. Try them again.'
  if (state === 'gone') return 'The checks it had are gone.'
  if (state === 'new' || triedAt === null) return 'Try them first.'
  const when = `Tried ${agoWords(new Date(triedAt), now)}`
  if (state === 'none') return `${when}, there are none`
  return state === 'passed' ? `${when}, passed` : 'The checks don’t work'
}

const NAMED = 8
/** What Score compares, and that a check may read more. */
export function watchedWords({ watched, watchedMore }: FolderRules): string {
  const more = watched.length - NAMED + watchedMore
  const names = watched.slice(0, NAMED).join(', ')
  return `Score watches these files: ${names}${more > 0 ? ` and ${more} more` : ''}. It can’t see what else the checks read.`
}

type Tried = FolderRules['tried'][number]
const by = (tried: Tried) => (tried.by === null ? '' : ` by ${tried.by}`)
export const outcomeWords = (tried: Tried): string =>
  ({
    refused: `Refused${by(tried)}`,
    asks: `You would be asked${by(tried)}`,
    allowed: 'No check minded',
    broken: `${tried.by ?? 'A check'} failed`,
  })[tried.outcome]

/** The one that says the most: what a check minded, else the first. */
export const telling = (tried: readonly Tried[]): Tried | undefined =>
  tried.find(({ outcome }) => outcome === 'refused') ??
  tried.find(({ outcome }) => outcome !== 'allowed') ??
  tried[0]
