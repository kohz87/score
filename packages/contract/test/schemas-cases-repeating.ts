import { ORCH_ACKNOWLEDGEMENT_TEXT } from '../src/orchestration.ts'

// Decision 183: Tasks › Repeating and Tasks › Recipes (contract section 22).
const job = {
  id: 'builder:a1',
  title: 'Morning summary',
  schedule: '0 8 * * *',
  description: 'Sum up yesterday.',
  lastRunAt: null,
  enabled: true,
  model: null,
  agentId: 'builder',
  nextRunAt: '2026-11-11T00:00:00.000Z',
  provider: null,
  deliverTo: { roomId: 'r', roomName: 'Team room' },
}
// RT.R5: a job Score keeps.
const fire = {
  at: '2026-12-22T09:00:00.000Z',
  outcome: 'missed',
  reason: 'Missed 2 times while Score was off.',
  jobId: null,
}
const ownJob = {
  ...job,
  id: 'rj_1',
  by: 'score',
  lastFire: fire,
  pausedReason: null,
  timezone: 'Asia/Singapore',
  spendCapUsd: 0.5,
}
const schedule = {
  workflowId: 'wf-1',
  recipeName: 'Release notes',
  schedule: '0 16 * * 5',
  timezone: 'Asia/Singapore',
  roomId: 'r',
  roomName: '#release',
  enabled: true,
  nextRunAt: null,
  lastRun: { at: '2026-11-07T08:00:00.000Z', outcome: 'missed', briefId: null, reason: null },
}

export const repeatingCases = [
  ['ScheduleTextSchema', 'every 2h', 'every two hours'],
  ['RoutineScheduleSchema', '30m', ''],
  ['ScoreScheduleSchema', 'at 2027-01-04T01:00:00.000Z', '30m'],
  ['WorkKeeperSchema', 'score', 'codex'],
  ['RepeatingFireSchema', fire, { ...fire, outcome: 'late' }],
  ['TimeZoneSchema', 'America/Argentina/Buenos_Aires', 'Mars/Base One'],
  ['DeliverToSchema', null, { roomId: '' }],
  [
    'PinnedModelSchema',
    { model: 'deep-model', provider: null },
    { model: 'two words', provider: null },
  ],
  ['RepeatingJobSchema', job, { ...job, agentId: undefined }],
  ['RepeatingJobsResponseSchema', { items: [job, ownJob], unreadable: ['lead'] }, { items: [job] }],
  [
    'CreateRepeatingJobSchema',
    {
      title: 'Morning',
      schedule: '0 8 * * 1-5',
      prompt: 'Sum up.',
      timezone: 'UTC',
      deliverTo: 'r',
      spendCapUsd: 0.5,
    },
    { title: 'Morning', schedule: 'on\ntwo lines', prompt: 'Sum up.' },
  ],
  [
    'PatchRepeatingJobSchema',
    { model: null, deliverTo: null, spendCapUsd: null },
    { spendCapUsd: 0 },
  ],
  [
    'MoveRepeatingJobSchema',
    { agentId: 'reviewer', accepts: 'Not copied: its script.' },
    { agentId: 'reviewer', extra: 1 },
  ],
  ['RepeatingJobChangesSchema', { why: 'Not copied: its script.' }, { why: '' }],
  ['MovedRepeatingJobSchema', { job, leftBehind: null }, { job }],
  [
    'RecipeScheduleSchema',
    schedule,
    { ...schedule, lastRun: { ...schedule.lastRun, outcome: 'late' } },
  ],
  ['RecipeSchedulesResponseSchema', { items: [schedule] }, { items: [{}] }],
  [
    'RecipeScheduleRequestSchema',
    {
      schedule: '0 16 * * 5',
      timezone: 'Asia/Singapore',
      roomId: 'r',
      enabled: true,
      agentMap: [{ agentId: 'builder', incarnation: 'inc-1' }],
      acknowledgement: { text: ORCH_ACKNOWLEDGEMENT_TEXT },
    },
    { schedule: '0 16 * * 5', timezone: 'Asia/Singapore', roomId: 'r', enabled: true },
  ],
  [
    'AgentAssignedSchema',
    {
      agentId: 'builder',
      repeating: [job],
      recipeSteps: [
        { workflowId: 'wf-1', recipeName: 'Release notes', stepLabel: 'Draft', schedule: null },
      ],
    },
    { agentId: 'builder', repeating: [] },
  ],
] as const
