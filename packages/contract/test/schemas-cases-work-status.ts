const at = '2026-12-29T10:00:00.000Z'
const step = { id: '1', text: 'Write the test', state: 'done', startedAt: at, doneAt: at }
const ask = { kind: 'question', id: 'q1', runId: 'run_1', text: 'Which size?', at }
const counts = { done: 1, total: 1 }
const agent = {
  ...{ forAgent: 'lead', waitsFor: null, now: 'Bash: pnpm test' },
  ...{ agentId: 'builder', runId: 'run_1', roomId: 'room', messageId: 'm1', state: 'asks' },
  ...{
    startedAt: at,
    endedAt: null,
    ask,
    ...counts,
    steps: [step],
    stepsLeft: 0,
    changedAt: null,
    listIsOver: false,
  },
}
const pause = {
  ...{ kind: 'exchange', id: 'e1', agentId: 'builder', forAgent: 'lead', reason: 'turn_failed' },
  ...{ text: 'Which size?', at },
}
const round = { round: 1, ...counts, agents: [agent] }
const work = {
  ...{ at, show: true, goal: { goalId: 'g1', round: 2 }, ...counts, agents: [agent] },
  ...{ running: { items: [], itemsLeft: 0, over: [] }, earlier: [round], pauses: [pause] },
}
const line = {
  ...{
    roomId: 'room',
    jobId: 'job',
    name: 'Website',
    title: null,
    kind: 'works',
    restarted: false,
  },
  ...{
    agentId: 'builder',
    ask: null,
    askKind: null,
    reason: null,
    step: 'Write the test',
    at,
    next: ['Run all tests'],
    ...counts,
  },
}
const home = { at, counts: { asks: 0, failed: 0, works: 1 }, lines: [line], linesLeft: 0 }

/** Decision 260 */
export const workStatusChanged = { roomId: 'room', jobId: 'job', runId: 'run_1', ...counts, updatedAt: at } // prettier-ignore
export const workStatusCases = [
  ['WorkStepStateSchema', 'left', 'gone'],
  // Done without a time when is no step that somebody did.
  ['WorkStepSchema', step, { ...step, doneAt: null }],
  ['WorkAgentStateSchema', 'waits', 'late'],
  ['WorkAskSchema', ask, { ...ask, kind: 'gate' }],
  ['WorkPauseSchema', pause, { ...pause, reason: 'late' }],
  ['WorkAgentSchema', agent, { ...agent, steps: Array.from({ length: 501 }, () => step) }],
  ['WorkRoundSchema', round, { ...round, round: 0 }],
  ['ChatWorkSchema', work, { ...work, goal: { goalId: 'g1' } }],
  ['ChatWorkResponseSchema', { asOfSeq: 1, work }, { work }],
  ['HomeWorkLineSchema', { ...line, step: null, now: 'Read: a.md' }, { ...line, kind: 'done' }],
  ['HomeWorkSchema', home, { ...home, lines: Array.from({ length: 101 }, () => line) }],
  ['HomeWorkResponseSchema', { asOfSeq: 1, home }, { asOfSeq: 1 }],
  ['ChatOpenedSchema', { roomId: 'room' }, { jobId: 'job' }],
  ['WorkStatusChangedSchema', workStatusChanged, { ...workStatusChanged, done: -1 }],
] as const
