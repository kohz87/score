const at = '2026-12-28T10:00:00.000Z'
const step = { id: '1', text: 'Write the test', state: 'doing' }
const command = {
  ...{ id: 'task-1', text: 'pnpm test', state: 'failed', exitCode: 1, startedAt: at, endedAt: at },
}
const agent = {
  ...{ id: 'task-2', name: 'Read the docs', kind: 'general-purpose', state: 'running' },
  ...{ doing: 'Reading', tokens: 1200, calls: 3, startedAt: at, endedAt: null },
}
const work = {
  ...{ runId: 'run_1', state: 'waiting', now: null, updatedAt: at },
  ...{ steps: [step], stepsLeft: 0, commands: [command], commandsLeft: 2 },
  ...{ agents: [agent], agentsLeft: 0 },
}

/** LW-2 */
export const longWorkCases = [
  ['LongWorkEndSchema', 'stopped', 'late'],
  ['LongWorkStepSchema', step, { ...step, state: 'pending' }],
  ['LongWorkCommandSchema', command, { ...command, exitCode: 'one' }],
  ['LongWorkAgentSchema', agent, { ...agent, tokens: -1 }],
  ['LongWorkSchema', work, { ...work, steps: Array.from({ length: 101 }, () => step) }],
  [
    'LongWorkChangedSchema',
    { runId: 'run_1', state: 'ended', now: null, updatedAt: at },
    { runId: 'run_1', state: 'over', now: null, updatedAt: at },
  ],
  ['LongWorkResponseSchema', { work: null }, {}],
  ['LongWorkOutputSchema', { text: 'ok', cut: false }, { text: 'ok' }],
] as const
