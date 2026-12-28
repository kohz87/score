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

const item = {
  ...{ runId: 'run_1', id: 'task-1', agentId: 'lead', kind: 'command', name: 'pnpm test' },
  ...{ state: 'running', exitCode: null, startedAt: at, endedAt: null, canStop: true, only: false },
}
const turn = {
  ...{ runId: 'run_1', state: 'working', now: null, steps: [step], stepsLeft: 0 },
  ...{ agentId: 'lead', roomId: 'room', messageId: 'm1', startedAt: at },
}
const running = { at, turns: [turn], items: [item], itemsLeft: 0, over: [] }

const allowed = { id: 'c1', command: 'npm test', folder: '/srv/shop', usedAt: null, known: true }
const tried = { command: 'git push', outcome: 'refused', by: 'tools/guard.py', words: 'No.' }
const rules = {
  ...{ folder: '/srv/shop', state: 'passed', triedAt: at, instructions: ['AGENTS.md'] },
  ...{ before: ['tools/guard.py'], after: [], changed: [], tried: [tried], notes: [] },
  ...{ watched: ['tools/guard.py'], watchedMore: 0 },
}
const settings = {
  ...{ offered: true, on: true, paused: false, background: true, mostAtOnce: 3, missing: [] },
  ...{ rules, commands: [allowed], folders: ['/srv/shop'], listNote: null },
}
const added = { command: 'npm test', folder: '/srv/shop', password: 'made up' }

/** Decision 245 */
export const longWorkSettingsCases = [
  ['LongCommandSchema', allowed, { ...allowed, command: '' }],
  ['TriedCommandSchema', tried, { ...tried, outcome: 'ran' }],
  ['FolderRulesSchema', rules, { ...rules, state: 'fine' }],
  ['LongWorkSettingsSchema', settings, { ...settings, folders: [] }],
  // On without the password is no request at all.
  ['LongWorkSwitchSchema', { on: true, password: 'made up' }, { on: true }],
  [
    'LongWorkTurnSchema',
    { on: true, password: 'made up', rules: { state: 'gone', triedAt: at } },
    // Nor on without what the window showed.
    { on: true, password: 'made up' },
  ],
  ['LongCommandAddSchema', added, { ...added, password: '' }],
  [
    'GoalCommandsSchema',
    {
      commands: [
        { id: 'c1', command: 'npm test', folder: '/srv/shop', runs: 'check', known: false },
      ],
      folders: ['/srv/shop'],
    },
    { commands: [], folders: [] },
  ],
  ['GoalCommandAddSchema', { ...added, runs: 'start' }, added],
  [
    'ForAgentSchema',
    { command: 'npm test', folder: '/srv/shop', known: true },
    { command: 'npm test' },
  ],
] as const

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
  ['RunningItemSchema', item, { ...item, kind: 'server' }],
  ['RunningTurnSchema', turn, { ...turn, state: 'late' }],
  ['ChatRunningSchema', running, { ...running, items: Array.from({ length: 101 }, () => item) }],
  ['ChatRunningResponseSchema', { asOfSeq: 1, running }, { running }],
  ['LongWorkOutputSchema', { text: 'ok', cut: false }, { text: 'ok' }],
] as const
