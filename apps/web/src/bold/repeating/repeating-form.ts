import {
  RoutineScheduleSchema,
  SCORE_SCHEDULE_HELP,
  ScoreScheduleSchema,
  type CreateRepeatingJob,
  type PatchRepeatingJob,
  type PinnedModel,
  type RepeatingJob,
  type Room,
} from '@score/contract'
import { onceOf, onceSchedule } from './once.ts'
import {
  DEFAULT_TIME,
  browserZone,
  buildSchedule,
  parseSchedule,
  type ScheduleKind,
} from './schedule-words.ts'

// Tasks › Repeating (TR.2): the new/edit panel's form, and what it sends. An edit sends only what changed.

/** A job that Score keeps (RT.R5): every new one is; an older one of Hermes' has no `by`. */
export const isOwn = (job: RepeatingJob | null): boolean => job === null || job.by === 'score'

export type FormKind = ScheduleKind | 'once'
export type Deliver = 'direct' | 'chat' | 'none'

export type RepeatingForm = {
  title: string
  prompt: string
  kind: FormKind
  time: string
  day: number
  custom: string
  /** The day of a job for one time, `YYYY-MM-DD`. */
  date: string
  agentId: string
  modelMode: 'own' | 'pinned'
  pinned: PinnedModel | null
  deliver: Deliver
  roomId: string
  /** What one run may spend in dollars, as typed; empty: no limit. Only in a group chat. */
  cap: string
}

/** The agent's one-to-one chat, where "its direct chat" results go; null when it has none. */
export function directRoomId(rooms: readonly Room[], directs: readonly Room[], agentId: string) {
  const direct = [...directs, ...rooms].find(
    (room) => (room.role === 'direct' || room.kind === 'direct') && room.members.includes(agentId),
  )
  return direct?.id ?? null
}

export function blankForm(agentId: string): RepeatingForm {
  return {
    title: '',
    prompt: '',
    kind: 'daily',
    time: DEFAULT_TIME,
    day: 1,
    custom: '',
    date: '',
    agentId,
    modelMode: 'own',
    pinned: null,
    deliver: 'direct',
    roomId: '',
    cap: '',
  }
}

export function formOf(
  job: RepeatingJob,
  rooms: readonly Room[],
  directs: readonly Room[],
): RepeatingForm {
  const once = job.by === 'score' ? onceOf(job.schedule) : null
  const parsed = parseSchedule(job.schedule)
  const target = job.deliverTo?.roomId ?? null
  const direct = directRoomId(rooms, directs, job.agentId)
  return {
    title: job.title,
    prompt: job.description,
    kind: once ? 'once' : parsed.kind,
    time: once?.time ?? parsed.time,
    day: parsed.day,
    custom: parsed.kind === 'custom' && !once ? job.schedule : '',
    date: once?.date ?? '',
    agentId: job.agentId,
    modelMode: job.model ? 'pinned' : 'own',
    pinned: job.model ? { model: job.model, provider: job.provider } : null,
    // Score's own job with no chat of its own works in the agent's direct chat.
    deliver:
      target === null
        ? job.by === 'score'
          ? 'direct'
          : 'none'
        : target === direct
          ? 'direct'
          : 'chat',
    roomId: target !== null && target !== direct ? target : '',
    cap: job.spendCapUsd ? String(job.spendCapUsd) : '',
  }
}

export const scheduleOf = (form: RepeatingForm) =>
  form.kind === 'once'
    ? onceSchedule(form)
    : buildSchedule(form.kind, form.time, form.day, form.custom)

const capOf = (form: RepeatingForm) =>
  form.deliver === 'chat' && form.cap.trim() ? Number(form.cap) : null

export const deliverId = (form: RepeatingForm, directId: string | null) =>
  form.deliver === 'direct' ? directId : form.deliver === 'chat' ? form.roomId || null : null

/** Plain words for the first thing wrong with the form, or null. `own`: Score keeps the job, not Hermes. */
export function formProblem(
  form: RepeatingForm,
  directId: string | null,
  own = false,
): string | null {
  if (!form.title.trim()) return 'Give it a title first.'
  if (!form.prompt.trim()) return 'Say what it does first.'
  const schedule = scheduleOf(form)
  if (schedule === null)
    return form.kind === 'once'
      ? 'Choose the day and the time.'
      : 'Give the time as HH:MM, like 08:00.'
  if (own && schedule && !ScoreScheduleSchema.safeParse(schedule).success)
    return SCORE_SCHEDULE_HELP
  // A job Hermes keeps: it takes any single line (30m, every monday 9am, cron), so only empty or
  // multi-line text is refused here. Recipe schedules are Score's and keep the stricter ScheduleTextSchema.
  if (!RoutineScheduleSchema.safeParse(schedule).success)
    return 'Give the schedule on one line, like 0 8 * * * or every 2h.'
  if (form.modelMode === 'pinned' && !form.pinned)
    return 'Pick the model to pin, or choose Its own.'
  if (form.deliver === 'chat' && !form.roomId) return 'Pick the chat the results go to.'
  const cap = capOf(form)
  if (cap !== null && !(cap > 0 && cap <= 10_000))
    return 'Give the limit in dollars, like 2, or leave it empty.'
  if (form.deliver === 'direct' && !directId && !own) return 'That agent has no direct chat yet.'
  return null
}

const samePin = (a: PinnedModel | null, b: PinnedModel | null) =>
  a === b || (a !== null && b !== null && a.model === b.model && a.provider === b.provider)

/** A new job: the agent comes from the path, the zone is the browser's. */
export function createBody(form: RepeatingForm, directId: string | null): CreateRepeatingJob {
  const to = deliverId(form, directId)
  return {
    title: form.title.trim(),
    schedule: scheduleOf(form)!,
    prompt: form.prompt.trim(),
    timezone: browserZone(),
    ...(form.modelMode === 'pinned' && form.pinned ? { model: form.pinned } : {}),
    ...(to ? { deliverTo: to } : {}),
    ...(capOf(form) === null ? {} : { spendCapUsd: capOf(form) }),
  }
}

/**
 * Only what changed since the panel opened (`before`). The job carries no zone of its own, so the zone goes with a
 * changed schedule and never alone. `directId` is the (new) agent's direct chat.
 */
export function patchBody(
  before: RepeatingForm,
  now: RepeatingForm,
  beforeTarget: string | null,
  directId: string | null,
): PatchRepeatingJob {
  const body: PatchRepeatingJob = {}
  if (now.title.trim() !== before.title.trim()) body.title = now.title.trim()
  if (now.prompt.trim() !== before.prompt.trim()) body.prompt = now.prompt.trim()
  const scheduleMoved =
    now.kind !== before.kind ||
    (now.kind === 'custom'
      ? now.custom.trim() !== before.custom.trim()
      : now.kind === 'once'
        ? now.date !== before.date || now.time !== before.time
        : now.time !== before.time ||
          (now.kind === 'weekly' || now.kind === 'monthly' ? now.day !== before.day : false))
  if (scheduleMoved) {
    body.schedule = scheduleOf(now)!
    body.timezone = browserZone()
  }
  const nowPin = now.modelMode === 'pinned' ? now.pinned : null
  const beforePin = before.modelMode === 'pinned' ? before.pinned : null
  if (!samePin(nowPin, beforePin)) body.model = nowPin
  const to = deliverId(now, directId)
  if (to !== beforeTarget) body.deliverTo = to
  if (capOf(now) !== capOf(before)) body.spendCapUsd = capOf(now)
  return body
}
