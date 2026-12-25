import type * as contract from '../src/index.ts'

// RT.U5-1, step C: looking around, its suggestions and the morning brief (contract section 31). All made up.
const at = '2026-12-25T08:00:00.000Z'
const model = { providerId: 'made-up', model: 'small' }
const look = {
  ...{ on: true, everyHours: 1, from: '08:00', to: '20:00', timezone: 'Europe/Berlin' },
  ...{ usdPerDay: 0.5, model, sources: ['lists', 'mcp:mail'] },
}
const brief = { on: true, at: '08:00', days: 'every', timezone: 'Europe/Berlin', telegram: false }
const action = { do: 'give', agentId: 'builder', title: 'Fix the search', text: 'It is slow.' }
const source = { kind: 'task', label: 'Slow search', link: '/b/tasks' }
const suggestion = {
  ...{ id: 'sg_1', title: 'Give it to builder', why: 'It hasn’t moved.', source, at, action },
  ...{ outside: true, digest: 'abc' },
}
const line = { id: 'approval:a1', text: 'builder waits.', link: null, agentId: 'builder' }
const hour = { time: '09:30', text: 'Planning', link: null, minutes: 30, meeting: true }
const today = {
  ...{ day: '2026-12-25', at, timezone: 'Europe/Berlin', opening: null, since: at },
  ...{ waits: [line], failed: [], done: [], today: [hour], missing: [], unread: ['done'] },
  more: { waits: 0, failed: 0, done: 0, today: 0 },
}
const home = {
  ...{ agentId: 'lead', look, brief, usedToday: 0.01, lookedAt: at, running: false },
  ...{ problem: null, limitReached: false, telegramLinked: false, today },
  suggestions: [suggestion],
}
const choice = { ...model, connection: 'Made up', own: true }

export const lookingCases = [
  ['LookSourceSchema', 'mcp:mail', 'shell'],
  ['LookModelSchema', model, { model: 'small' }],
  // Switched on without a model, so without a price.
  ['LookingSettingsSchema', look, { ...look, model: null }],
  ['BriefSettingsSchema', brief, { ...brief, at: '12:00' }],
  ['PutHomeLookingRequestSchema', { agentId: 'lead', look }, { agentId: 'lead', look: { on: 1 } }],
  ['SuggestedActionSchema', action, { do: 'send', text: 'Hello' }],
  ['SuggestionSourceSchema', source, { ...source, kind: 'web' }],
  ['SuggestionSchema', suggestion, { ...suggestion, outside: undefined }],
  ['PressSuggestionRequestSchema', { do: 'go', seen: 'abc' }, { do: 'not_now', seen: 'abc' }],
  ['PressSuggestionResponseSchema', { id: 'sg_1', link: null }, { id: 'sg_1' }],
  ['BriefLineSchema', line, { ...line, count: 0 }],
  ['BriefHourSchema', hour, { ...hour, minutes: 1.5 }],
  ['BriefPartSchema', 'waits', 'opening'],
  ['BriefSchema', today, { ...today, unread: ['opening'] }],
  ['HomeLookingSchema', home, { ...home, usedToday: -1 }],
  ['HomeLookingResponseSchema', { asOfSeq: 1, main: home }, { asOfSeq: 1 }],
  [
    'HomeLookingChoicesSchema',
    { models: [choice], cheapest: null, sources: [{ id: 'notes', label: 'Notes' }] },
    { models: [model], cheapest: null, sources: [] },
  ],
] as const satisfies ReadonlyArray<readonly [keyof typeof contract, unknown, unknown]>
