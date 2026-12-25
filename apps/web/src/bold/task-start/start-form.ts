import type { TaskStart, TaskWaitRule, TaskWhen } from '@score/contract'
import { onceOf, onceSchedule, type OnceForm } from '../repeating/once.ts'
import { browserZone } from '../repeating/schedule-words.ts'

// The answer to "When does it start?" while it is being chosen, and what is sent of it.

export type StartKind = 'now' | 'time' | 'after' | 'myself'
export type StartForm = OnceForm & {
  kind: StartKind
  /** The other half as well: other tasks beside a time, or a time beside other tasks. */
  both: boolean
  after: string[]
  rule: TaskWaitRule
}

export const blankStart = (kind: StartKind = 'now'): StartForm => ({
  ...{ kind, both: false, date: '', time: '', after: [], rule: 'done' },
})
export function startFormOf(start: TaskStart | undefined): StartForm {
  if (!start) return blankStart('time')
  const after = start.after.map(({ id }) => id)
  const time = start.at === null ? null : onceOf(`at ${start.at}`)
  return {
    kind: time ? 'time' : after.length ? 'after' : start.wanted ? 'time' : 'myself',
    both: time !== null && after.length > 0,
    ...(time ?? { date: '', time: '' }),
    ...{ after, rule: start.rule },
  }
}

export const hasTime = ({ kind, both }: StartForm) => kind === 'time' || (kind === 'after' && both)
export const hasTasks = ({ kind, both }: StartForm) => kind === 'after' || (kind === 'time' && both)

/** What the form says, or what is still missing in words. `before`: the time it had, sent back as it was if untouched. */
export function whenOf(
  form: StartForm,
  now: Date,
  before: string | null = null,
): { when: TaskWhen } | { problem: string } {
  if (form.kind === 'now' || form.kind === 'myself') return { when: { kind: form.kind } }
  const wait: Extract<TaskWhen, { kind: 'wait' }> = { kind: 'wait' }
  if (hasTime(form)) {
    if (!form.date || !form.time) return { problem: 'Choose a day and a time.' }
    const same = before === null ? null : onceOf(`at ${before}`)
    const at =
      same?.date === form.date && same.time === form.time
        ? before
        : onceSchedule(form)?.slice('at '.length)
    if (!at)
      return { problem: 'The clocks change then, and that time doesn’t come. Choose another.' }
    if (new Date(at) <= now) return { problem: 'That time has passed. Choose a later one.' }
    Object.assign(wait, { at, timezone: browserZone() })
  }
  if (hasTasks(form)) {
    if (!form.after.length) return { problem: 'Choose a task it waits for.' }
    Object.assign(wait, { after: form.after, rule: form.rule })
  }
  return { when: wait }
}

/** The time goes, the tasks it waits for stay; without any the person starts it. */
export const withoutTime = ({ after, rule }: TaskStart): TaskWhen =>
  after.length ? { kind: 'wait', after: after.map(({ id }) => id), rule } : { kind: 'myself' }
