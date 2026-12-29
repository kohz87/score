// Long work: the goal (contract section 34).
const orders = {
  ...{ text: 'Tidy the list.', starts: 'atlas', added: ['birch'], screens: { birch: 'browser' } },
  ...{ end: { kind: 'rounds', rounds: 3 }, stopEarly: true, goOnAfterReset: false },
  doneWhen: [{ id: 'a', kind: 'see', words: 'The list is short.' }],
  askFirst: { look: true, packages: true },
}
const line = { ...orders.doneWhen[0], state: 'says', by: 'Atlas', round: 1, note: null }
const agent = { agentId: 'atlas', name: 'Atlas', starts: true, named: false, screen: null }
const part = {
  ...{ id: 'p', parentId: null, agentId: 'atlas', name: 'Atlas', own: false, words: 'All of it' },
  ...{ state: 'working', waitsFor: null, chat: { roomId: 'r', jobId: null } },
}
const goal = {
  ...{ id: 'g', roomId: 'r', jobId: 'j', messageId: 'm', version: 1, state: 'running', orders },
  ...{ changed: false, agents: [agent], unknown: [], round: 1, end: orders.end, lines: [line] },
  ...{ parts: [part], startedAt: '2026-12-28T08:00:00.000Z', paused: null, ended: null },
  offers: {
    ...{ agents: [{ agentId: 'atlas', name: 'Atlas', label: 'Codex' }], commands: ['make test'] },
    commandsIn: '/srv/list',
    ...{ screens: { atlas: ['browser'] }, limit: false, draft: false, noStart: null },
  },
}
const room = {
  ...{ name: 'Website', members: ['atlas'], cannot: ['Scout'] },
  folders: { atlas: { path: '/srv/list', owner: null } },
  left: { agentId: 'birch', name: 'Birch', from: 'room' },
}
const at = '2026-12-28T08:00:00.000Z'
const file = { path: 'list.md', added: 3, removed: null }
const round = { round: 1, words: 'Made it shorter.', files: 1, startedAt: at, endedAt: null }
const work = {
  ...{ id: 'g', long: false, turnMinutes: 30, copy: { branch: 'goal-1', note: null } },
  ...{ files: [file], filesLeft: 0, rounds: [round], unread: 1 },
  now: { kind: 'agent', agentId: 'atlas', name: 'Atlas', runId: null },
  chat: { roomId: 'r', jobId: 'j' },
}
const place = { notes: ['2 files aren’t saved in Git.'], leftOut: ['data.csv'], leftOutMore: false }
const out = {
  ...{ name: 'notes/token.txt', count: 1, why: 'key' },
  ...{ canSave: true, isSaved: false, isLoose: false },
}
const look = {
  ...{ folder: '~/list', names: ['list.md'], out: [out], outMore: 0, list: 'new', isSure: true },
  maybe: [{ name: 'list.md', why: 'password', isOut: false, isLoose: false }],
  seen: 'c'.repeat(64),
}
const use = { tokens: 1200, price: { usd: 0.4, atMost: true }, spentUsd: null, limits: [] }
const seen = { into: 'main', head: 'a'.repeat(40), tip: 'b'.repeat(40) }

const started = {
  ...{ id: 'g', roomId: 'r', jobId: 'j', agentId: 'atlas', name: 'Atlas', text: 'Tidy the list' },
  ...{ state: 'paused', paused: { reason: 'you', note: null, at: '2026-12-28T09:00:00.000Z' } },
}

const oldCopy = {
  ...{ lost: null, seen: 'a1', kept: [], more: { places: 0, files: 0 }, goes: [] },
  ...{ where: '~/kept/a', days: 30, stays: null },
}

export const goalCases = [
  ['GoalFileSchema', file, { ...file, added: 0.5 }],
  ['GoalNamedFileSchema', { path: 'notes.md', canSave: true }, { path: 'notes.md' }],
  ['GoalSaveFileSchema', { path: 'notes.md' }, { path: '' }],
  [
    'GoalOldCopySchema',
    { ...oldCopy, kept: [{ name: 'uploads/', count: 2 }], goes: ['node_modules'] },
    { ...oldCopy, days: undefined },
  ],
  ['GoalRemoveCopySchema', { seen: 'a1' }, { seen: '' }],
  ['GoalRemoteSchema', { remote: true }, {}],
  ['GoalRoundSchema', round, { ...round, round: 0 }],
  ['GoalDoingSchema', { kind: 'packages', done: 1, total: 2 }, { kind: 'packages', done: 1 }],
  ['GoalWorkSchema', work, { ...work, now: { kind: 'agent' } }],
  ['GoalWorkResponseSchema', { asOfSeq: 1, work }, { asOfSeq: 1, work: null }],
  ['GoalUseSchema', use, { ...use, tokens: -1 }],
  ['GoalMergeSeenSchema', seen, { ...seen, force: true }],
  ['GoalGitSchema', { state: 'cant', why: 'It is in another one.' }, { state: 'cant' }],
  ['GoalGitOutSchema', out, { ...out, why: 'secret' }],
  ['GoalGitLookSchema', look, { ...look, seen: 'c' }],
  ['GoalGitChoicesSchema', { leave: ['list.md'] }, { leave: [''] }],
  ['GoalPlaceQuerySchema', { starts: 'builder' }, { starts: '' }],
  ['GoalGitLookRequestSchema', { starts: 'builder', leave: ['list.md'] }, { starts: '' }],
  ['GoalGitSetRequestSchema', { seen: look.seen, save: [out.name] }, { save: [out.name] }],
  ['GoalGitSetSchema', { state: 'changed', look }, { state: 'set', files: 1 }],
  [
    'GoalPlaceResponseSchema',
    { ...place, stays: { first: [{ name: 'uploads/', count: 12 }], places: 1, files: 12 } },
    { ...place, stays: { first: [{ name: 'uploads/', count: 0 }], places: 1, files: 0 } },
  ],
  ['GoalScreenSchema', 'desktop', 'phone'],
  ['GoalEndSchema', { kind: 'me' }, { kind: 'rounds', rounds: 0 }],
  ['GoalLineSchema', orders.doneWhen[0], { ...orders.doneWhen[0], state: 'met' }],
  // Whoever saves can't say more than the card has: a state or a tick is no field of it.
  ['GoalOrdersSchema', { ...orders, bring: ['data.csv'] }, { ...orders, state: 'running' }],
  ['GoalStateSchema', 'filling', 'stopped'],
  ['GoalPauseReasonSchema', 'brake', 'met'],
  ['GoalOutcomeSchema', 'not_met', 'done'],
  ['GoalAgentSchema', agent, { ...agent, screen: 'phone' }],
  ['GoalLineStateSchema', 'stale', 'grey'],
  ['GoalLineViewSchema', line, { ...line, state: 'ticked' }],
  ['GoalPartStateSchema', 'waits', 'paused'],
  ['GoalPartSchema', part, { ...part, own: undefined }],
  ['GoalViewSchema', { ...goal, room }, { ...goal, room: { ...room, left: 'atlas' } }],
  ['GoalResponseSchema', { asOfSeq: 1, goal }, { asOfSeq: 1, goal: null }],
  ['OpenGoalResponseSchema', { asOfSeq: 1, goal: null }, { asOfSeq: 1 }],
  ['StartedGoalSchema', started, { ...started, state: 'filling' }],
  ['StartedGoalsResponseSchema', { asOfSeq: 1, goals: [started] }, { asOfSeq: 1 }],
  ['PutGoalRequestSchema', { version: 1, orders }, { version: 1, orders, state: 'waiting' }],
  ['GoalVersionRequestSchema', { version: 2 }, {}],
  ['GoalTakeOverRequestSchema', { agentId: 'birch' }, { agentId: 'birch', version: 2 }],
  ['GoalChangedSchema', { id: 'g', roomId: 'r', jobId: 'j' }, { id: 'g', roomId: 'r' }],
] as const
