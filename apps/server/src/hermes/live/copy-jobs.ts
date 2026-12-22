import { join } from 'node:path'
import { z } from 'zod'
import type { HermesJob } from '../../domain/hermes-copy/types.ts'
import { cleanItem, hasFolder, isSet, refused, type ReadBudget } from './copy-safe.ts'
import { JobSchema, readJobRows, scheduleText, type Job } from './routines.ts'

/** Carried over, or Hermes' own bookkeeping. Every other field that is set is named: a new one of Hermes too. */
const KNOWN = new Set([
  ...['id', 'name', 'prompt', 'schedule', 'schedule_display', 'timezone', 'enabled', 'model'],
  ...['state', 'paused_at', 'paused_reason', 'created_at', 'updated_at', 'next_run_at'],
  ...['last_run_at', 'last_status', 'last_error', 'last_delivery_error'],
])
/** The type has no place for "not known", and the computer's zone in its stead would be a guess nobody sees. */
export const ZONE_UNKNOWN = 'the time zone of the agent in Hermes (Score can’t read it)'

const ScheduleSchema = z.object({ kind: z.string().optional(), run_at: z.string().optional() })
const RepeatSchema = z
  .object({ times: z.int().nullish(), completed: z.int().nonnegative().nullish() })
  .nullish()
const filled = (value: string | null | undefined) => value?.trim() || null
/** With an offset it is one moment. Without one it is a time in a zone that has to be named. */
const hasOffset = (time: string) => /(?:Z|[+-]\d\d:?\d\d)$/i.test(time)

function copiedJob(job: Job): HermesJob {
  const raw: Record<string, unknown> = job
  const left = Object.keys(raw).filter((name) => {
    if (KNOWN.has(name) || !isSet(raw[name])) return false
    if (name === 'deliver') return raw[name] !== 'local'
    if (name === 'repeat') return !RepeatSchema.safeParse(raw[name]).success
    return name !== 'provider' || !filled(job.model)
  })
  const given = ScheduleSchema.safeParse(job.schedule)
  const { kind, run_at: runAt } = given.success ? given.data : {}
  const text = scheduleText(job)
  if (!text) left.push('schedule')
  const at = kind === 'once' ? (runAt ?? null) : null
  const moment = at && hasOffset(at) ? new Date(at) : null
  const timezone = filled(job.timezone)
  // An interval and a moment are the same everywhere.
  if (!timezone && kind !== 'interval' && !moment) left.push(ZONE_UNKNOWN)
  const repeat = RepeatSchema.safeParse(raw.repeat).data
  const model = filled(job.model)
  return {
    id: job.id,
    name: job.name ?? '',
    prompt: job.prompt ?? '',
    schedule: {
      text,
      at: moment && !Number.isNaN(moment.getTime()) ? moment.toISOString() : at,
    },
    timezone,
    enabled: job.enabled !== false,
    runsLeft: repeat?.times == null ? null : Math.max(0, repeat.times - (repeat.completed ?? 0)),
    model: model ? { model, provider: filled(job.provider) } : null,
    left,
  }
}

export function readCopyJobs(home: string, budget: ReadBudget): HermesJob[] {
  if (!hasFolder(join(home, 'cron'), 'cron')) return []
  return readJobRows(home).map((row, index) => {
    budget.spend(JSON.stringify(row).length)
    const job = JobSchema.safeParse(row)
    if (!job.success) throw refused(`Job ${index + 1} in its list isn’t complete.`)
    return cleanItem(copiedJob(job.data))
  })
}
