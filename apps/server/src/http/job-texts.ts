import type { RoutineSummary } from '@score/contract'

/**
 * What a browser that isn't paired may see of a repeating job (RT.U1-15): its name, agent, times and state. What the agent
 * is asked to do, why a run failed, its model, chat and cap are left out, and `needsPairing` beside the list says so.
 * Written as what is kept, so a field added to a job later stays out until it is named here.
 */
export const withoutJobTexts = (one: RoutineSummary): RoutineSummary => ({
  id: one.id,
  title: one.title,
  schedule: one.schedule,
  description: '',
  descriptionComplete: false,
  lastRunAt: one.lastRunAt,
  enabled: one.enabled,
  ...(one.nextRunAt !== undefined && { nextRunAt: one.nextRunAt }),
  ...(one.timezone !== undefined && { timezone: one.timezone }),
  ...(one.by !== undefined && { by: one.by }),
  ...(one.lastFire !== undefined && {
    lastFire: one.lastFire && { ...one.lastFire, reason: null, jobId: null },
  }),
})
