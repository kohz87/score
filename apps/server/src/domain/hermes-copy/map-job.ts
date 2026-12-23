import {
  PinnedModelSchema,
  ScoreScheduleSchema,
  TimeZoneSchema,
  type CreateRepeatingJob,
  type PinnedModel,
} from '@score/contract'
import { nextTime, tooOften } from '../repeating/due.ts'
import { whenItRepeats } from '../repeating/words.ts'
import { nextFire, parseSchedule } from '../schedule-next.ts'
import { KEY_REMOVED } from './plan-items.ts'
import { modelAt, type ScoreProvider } from './provider-match.ts'
import type { HermesJob } from './types.ts'

// A repeating job of Hermes as one of Score's (RT.R7-5). Pure. What doesn't come along is named: nothing is dropped, and no
// time is guessed. The copy itself is made, turned off, by `copied-work.ts`.

export type NewRepeating = CreateRepeatingJob & { timezone: string }

export interface JobHave {
  now: string
  /** The computer's zone: that of a job for which Hermes names none. */
  hostZone: string
  /** The zone the person reads times in. */
  shownZone: string
  providers: readonly ScoreProvider[]
  /** The job is for an agent on Hermes, which knows the model by the same names. */
  onHermes?: boolean
}

export type MappedJob =
  | {
      result: 'copied' | 'changed'
      job: NewRepeating
      why: string | null
      /** Its schedule and next times in words. It changes with the clock, so it belongs in no digest. */
      when: string
    }
  | { result: 'left'; job?: undefined; why: string; when: null }

const LEFT_WORDS: Record<string, string> = {
  script: 'its script',
  monitor_script: 'its script',
  no_agent: 'running without the agent',
  context_from: 'input from other jobs',
  enabled_toolsets: 'its own tools',
  workdir: 'its own folder',
  deliver: 'delivery to another place',
  skills: 'its skills',
  skill: 'its skills',
}
/** "its script, its skills": fields of Hermes that are set and don't come along; an unknown one by its own name. */
export const leftInWords = (left: readonly string[]): string =>
  [
    ...new Set(left.map((name) => (Object.hasOwn(LEFT_WORDS, name) ? LEFT_WORDS[name]! : name))),
  ].join(', ')

/** What a job or a task leaves behind, as sentences. That a key was taken out is no part that stays there. */
export function notCopied(left: readonly string[]): string[] {
  const parts = left.filter((name) => name !== KEY_REMOVED)
  return [
    ...(parts.length ? [`Not copied: ${leftInWords(parts)}.`] : []),
    ...(parts.length < left.length ? [KEY_REMOVED] : []),
  ]
}

/** Cut without leaving half a character. */
export const cut = (text: string, max: number): string =>
  text.length <= max ? text : text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '')

const DAY = 86_400_000
const MAX_PROMPT = 32_000
const MAX_TITLE = 200

/** A time of Hermes as a moment; one without an offset is the clock's in `zone`. Null: it can't be read. */
function momentOf(at: string, zone: string): Date | null {
  const parts =
    /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d)(?:\.\d+)?)?)?(Z|[+-]\d\d:?\d\d)?$/.exec(
      at.trim(),
    )
  if (!parts) return null
  if (parts[7]) {
    const known = new Date(at.trim().replace(' ', 'T'))
    return Number.isNaN(known.getTime()) ? null : known
  }
  const [y, mo, d, h, mi, s] = parts.slice(1, 7).map((part) => Number(part ?? 0)) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ]
  const guess = Date.UTC(y, mo - 1, d, h, mi)
  // The one reader of clocks in zones answers it: the first time these numbers come round near that day.
  const found = nextFire(`${mi} ${h} ${d} ${mo} *`, zone, new Date(guess - 2 * DAY))
  if (!found || Math.abs(found.getTime() - guess) > 2 * DAY || s > 59) return null
  return new Date(found.getTime() + s * 1000)
}

const EVERY = /^every\s+(\d{1,9})\s*(m|mins?|minutes?|h|hrs?|hours?|d|days?)$/i
/** Hermes writes every interval in minutes (`every 120m`); Score's own form holds four digits and has hours and days. */
function intervalOf(text: string): string | null {
  const [, count, unit] = EVERY.exec(text) ?? []
  if (count === undefined || unit === undefined) return null
  const minutes =
    Number(count) * { m: 1, h: 60, d: 1440 }[unit[0]!.toLowerCase() as 'm' | 'h' | 'd']
  const [size, letter] =
    minutes % 1440 === 0 ? [1440, 'd'] : minutes % 60 === 0 ? [60, 'h'] : [1, 'm']
  return `every ${minutes / size}${letter}`
}

/** With a day of the month and a weekday both set, cron takes either; whether `1-31` counts as set isn't agreed on. */
function daysAreUnclear(schedule: string): boolean {
  const parsed = parseSchedule(schedule)
  return (
    parsed?.kind === 'cron' &&
    parsed.daysSet &&
    parsed.weekdaysSet &&
    (parsed.days.size === 31 || parsed.weekdays.size === 7)
  )
}

function inZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return TimeZoneSchema.safeParse(zone).success
  } catch {
    return false
  }
}

const SHOWN_TIMES = 3
function inWords(job: NewRepeating, { now, shownZone }: JobHave): string {
  const form = `Runs ${whenItRepeats(job.schedule, job.timezone)}, time zone ${job.timezone}.`
  if (job.schedule.startsWith('every ')) return `${form} It counts from when you turn it on.`
  const format = new Intl.DateTimeFormat('en-GB', {
    timeZone: shownZone,
    dateStyle: 'medium',
    timeStyle: 'short',
  })
  const times: string[] = []
  let at: Date | null = new Date(now)
  while (at && times.length < SHOWN_TIMES) {
    at = nextTime({ schedule: job.schedule, timezone: job.timezone, anchor_at: now }, at)
    if (at) times.push(format.format(at))
  }
  return `${form} Next: ${times.join('; ')} (${shownZone}).`
}

export function mapJob(job: HermesJob, have: JobHave): MappedJob {
  const left = (why: string): MappedJob => ({ result: 'left', why, when: null })
  const prompt = job.prompt.replaceAll('\0', '').trim()
  // Without the agent, Hermes never reads the text: as a turn it would be new, paid work.
  if (
    job.left.includes('no_agent') ||
    (!prompt && job.left.some((name) => /(?:^|_)script/.test(name)))
  )
    return left('It runs a script, not the agent.')
  if (!prompt) return left('It has no text for the agent.')
  if (prompt.length > MAX_PROMPT) return left('Its text is longer than 32,000 characters.')
  if (job.runsLeft !== null && job.runsLeft < 1) return left('It has no runs left.')

  const timezone = job.timezone ?? have.hostZone
  if (!inZone(timezone)) return left(`Score doesn’t know its time zone “${timezone}”.`)
  const text = job.schedule.text.trim()
  let schedule: string
  if (job.schedule.at !== null) {
    const at = momentOf(job.schedule.at, timezone)
    if (!at) return left(`Score can’t read its time “${job.schedule.at}”.`)
    if (at.getTime() <= Date.parse(have.now)) return left('Its time has passed.')
    schedule = `at ${at.toISOString()}`
  } else {
    const known = ScoreScheduleSchema.safeParse(intervalOf(text) ?? text)
    // Hermes has no `at …`: such a text without a time isn't one that is known to run once.
    if (!known.success || text.startsWith('at '))
      return left(`Score doesn’t take the schedule “${text}”.`)
    schedule = known.data
    if (tooOften(schedule)) return left('Score repeats a job at most every 5 minutes.')
    if (!nextTime({ schedule, timezone, anchor_at: have.now }, new Date(have.now)))
      return left(`Its schedule “${text}” never comes.`)
  }

  const why: string[] = []
  if (prompt.length !== job.prompt.trim().length)
    why.push('Characters that can’t be shown were taken out of its text.')
  const name = job.name.replace(/[\r\n\0]+/g, ' ').trim()
  const title = cut(name || prompt.replace(/\s+/g, ' ').slice(0, 50), name ? MAX_TITLE : 50).trim()
  if (name.length > MAX_TITLE) why.push('Its name was shortened.')
  const model = pinned(job, have)
  if (job.model && !model) why.push('Uses the agent’s model.')
  if (job.runsLeft !== null && job.schedule.at === null) why.push('Runs until you turn it off.')
  if (daysAreUnclear(schedule))
    why.push('Its days can be read in two ways: look at the next times before you turn it on.')
  why.push(...notCopied(job.left))
  const made: NewRepeating = { title, prompt, schedule, timezone, model }
  return {
    result: why.length ? 'changed' : 'copied',
    job: made,
    why: why.length ? why.join(' ') : null,
    when: inWords(made, have),
  }
}

function pinned({ model }: HermesJob, { providers, onHermes }: JobHave): PinnedModel | null {
  if (!model) return null
  if (onHermes) return PinnedModelSchema.safeParse(model).data ?? null
  if (!model.provider) return null
  const at = modelAt({ provider: model.provider, model: model.model }, providers)
  if ('why' in at) return null
  const { providerId: provider, model: name } = at.choice
  return PinnedModelSchema.safeParse({ model: name, provider }).data ?? null
}
