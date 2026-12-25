import { TaskWaitRuleSchema, type TaskStart, type TaskWaitRule } from '@score/contract'
import { z } from 'zod'
import { timeWords, type Wait } from '../../domain/score-tasks/start.ts'

// How an agent says when a task starts (decision 229), the same in `tasks.create` and `tasks.give`. Whether it starts by itself at
// all isn't said here: that stays what the agent may do today.

export interface StartInput {
  dependsOn?: string[] | undefined
  startAt?: string | undefined
  startRule?: TaskWaitRule | undefined
}
export const START_INPUT = {
  dependsOn: z.array(z.string().min(1).max(256)).max(20).optional(),
  startAt: z.iso.datetime({ offset: true }).optional(),
  startRule: TaskWaitRuleSchema.optional(),
}
export const START_HELP =
  '`dependsOn`: ids of tasks that must be done first; with `startRule` "ended" it is enough that they ended, whatever came out. `startAt`: not before this time, with its offset, as in 2026-12-28T09:00:00+01:00.'

export const waitOf = ({ dependsOn, startAt, startRule }: StartInput): { when?: Wait } =>
  startAt === undefined && startRule === undefined
    ? {}
    : {
        when: {
          ...(startAt === undefined ? {} : { at: new Date(startAt).toISOString() }),
          ...(dependsOn?.length ? { after: [...new Set(dependsOn)] } : {}),
          ...(startRule === undefined ? {} : { rule: startRule }),
        },
      }

/** `not before Mon 28 Dec, 09:00 (UTC), after T-12`; null: nothing holds it. */
export function startsWhen({ start }: { start?: TaskStart | undefined }): string | null {
  const words = [
    ...(start?.at ? [`not before ${timeWords(start.at, start.timezone)}`] : []),
    ...(start?.after.length ? [`after ${start.after.map(({ key }) => key).join(', ')}`] : []),
  ]
  return words.length ? words.join(', ') : null
}
