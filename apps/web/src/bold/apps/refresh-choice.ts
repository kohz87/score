import type { AppPatch, AppRefresh, RecipeSchedule, RepeatingJob } from '@score/contract'
import { buildSchedule, scheduleWords, type ScheduleKind } from '../repeating/schedule-words.ts'

// "Refresh its data" (RT.U3-7; pure): what the list offers, which line is the app's, and what a line asks of the server.

export type RefreshPatch = NonNullable<AppPatch['refresh']>
export interface RefreshOption {
  value: string
  label: string
  /** Null: the line of a schedule that can only be kept, or that is still to be written. */
  patch: RefreshPatch | null
}
/** The line that opens the fields for a day and a time. */
export const ANOTHER = 'another'
const NOW = 'now'

const PRESETS = [
  ['0 8 * * 1', 'Every Monday at 08:00'],
  ['0 7 * * *', 'Every day at 07:00'],
] as const

export function refreshOptions(
  refresh: AppRefresh,
  jobs: readonly Pick<RepeatingJob, 'id' | 'schedule' | 'timezone'>[],
  recipes: readonly Pick<RecipeSchedule, 'workflowId' | 'recipeName' | 'schedule'>[],
  timezone: string,
): { value: string; options: RefreshOption[] } {
  const options: RefreshOption[] = [
    { value: 'never', label: 'Never', patch: 'never' },
    ...PRESETS.map(([schedule, label]) => ({
      ...{ value: schedule, label, patch: { schedule, timezone } },
    })),
    { value: 'on_open', label: 'When I open it', patch: 'on_open' },
    ...recipes.map(({ workflowId, recipeName, schedule }) => ({
      value: `recipe ${workflowId}`,
      label: `With the workflow “${recipeName}” (${scheduleWords(schedule)})`,
      patch: { recipeSchedule: workflowId },
    })),
  ]
  const another = { value: ANOTHER, label: 'At another time…', patch: null }
  const kept = (label: string) => ({
    value: NOW,
    options: [...options, { value: NOW, label, patch: null }, another],
  })
  if (typeof refresh === 'string') return { value: refresh, options: [...options, another] }
  if ('recipeSchedule' in refresh) {
    const value = `recipe ${refresh.recipeSchedule}`
    return options.some((option) => option.value === value)
      ? { value, options: [...options, another] }
      : kept('With a workflow')
  }
  const job = jobs.find(({ id }) => id === refresh.job)
  if (!job) return kept('On a schedule')
  const elsewhere = job.timezone && job.timezone !== timezone
  if (!elsewhere && PRESETS.some(([schedule]) => schedule === job.schedule))
    return { value: job.schedule, options: [...options, another] }
  return kept(scheduleWords(job.schedule) + (elsewhere ? ` (${job.timezone})` : ''))
}

/** The days of the fields for another time: every day, on weekdays, or on one day of the week (0 is Sunday). */
export type RefreshDay = 'daily' | 'weekdays' | `${number}`
/** Null when the time isn't one. */
export function anotherTime(day: RefreshDay, time: string, timezone: string): RefreshPatch | null {
  const weekly = day !== 'daily' && day !== 'weekdays'
  const kind: ScheduleKind = weekly ? 'weekly' : day
  const schedule = buildSchedule(kind, time, weekly ? Number(day) : 0, '')
  return schedule === null ? null : { schedule, timezone }
}
