import {
  LOOK_USD_PER_DAY,
  type HomeLookingChoices,
  type LookingSettings,
  type LookModel,
} from '@score/contract'

// What the two cards of looking around and the brief say and start with (RT.U5-1, step C).

export const hereZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone

export const EVERY = { 1: 'every hour', 3: 'every 3 hours', 6: 'every 6 hours' } as const
/** Always US dollars: that is what the limit is kept in. */
export const dollars = (usd: number): string => `$${usd.toFixed(2)}`
export const limitsWith = (now: number): number[] =>
  [...new Set<number>([...LOOK_USD_PER_DAY, now])].sort((a, b) => a - b)

const same = (a: LookModel | null, b: LookModel | null) =>
  a !== null && b !== null && a.providerId === b.providerId && a.model === b.model
export const modelKey = ({ providerId, model }: LookModel): string =>
  JSON.stringify([providerId, model])

const listed = (names: string[]): string =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
/** "Notes" in the middle of a sentence; a connector keeps its name. */
const within = ({ id, label }: HomeLookingChoices['sources'][number]): string =>
  id.startsWith('mcp:') ? label : label.charAt(0).toLowerCase() + label.slice(1)

/** What it would start with: what the person had before, else Score's own things and the cheapest model. */
export function startWith(
  before: LookingSettings,
  { models, cheapest, sources }: HomeLookingChoices,
): LookingSettings {
  const kept = before.sources.filter((id) => sources.some((one) => one.id === id))
  const own = sources.filter(({ id }) => !id.startsWith('mcp:')).map(({ id }) => id)
  const model = models.some((one) => same(one, before.model)) ? before.model : cheapest
  return { ...before, on: true, timezone: hereZone(), model, sources: kept.length ? kept : own }
}

/** What will be read, how often and what it may cost, in one sentence. */
export function whatItWillDo(
  name: string,
  { sources, everyHours, from, to, usdPerDay }: LookingSettings,
  choices: HomeLookingChoices,
): string {
  const read = choices.sources.filter(({ id }) => sources.includes(id)).map(within)
  return `${name} will read ${listed(read)} ${EVERY[everyHours]} between ${from} and ${to}, for at most ${dollars(usdPerDay)} a day.`
}

/** Why it can't be switched on; null: it can. */
export function whyNot(
  { model, sources, from, to }: LookingSettings,
  { models }: HomeLookingChoices,
): string | null {
  if (models.length === 0)
    return 'Score knows no price for any of your models, so it can’t keep to a daily limit. Set a price for one in Settings, Models.'
  if (!model)
    return 'Score knows no price for the models of this agent’s own connection. Choose a model that has one.'
  if (sources.length === 0) return 'Choose what it looks at.'
  if (from >= to) return 'It has to end later than it begins.'
  return null
}
