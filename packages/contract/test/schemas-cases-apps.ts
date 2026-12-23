import type * as Contract from '../src/index.ts'
import * as contract from '../src/index.ts'
import { at } from './fixtures-common.ts'

const you = { kind: 'person', id: 'you', name: 'You' } as const
export const files = [
  { kind: 'workspace', agentId: 'designer', path: 'out/timer.html' },
  { kind: 'document', mediaId: 'media-1' },
  { kind: 'typed', messageId: 'message-1', block: 2 },
] satisfies Contract.AppFile[]
export const refreshes = [
  'never',
  'on_open',
  { job: 'job-1' },
  { recipeSchedule: 'recipe-1' },
] satisfies Contract.AppRefresh[]
const model = { providerId: 'local', model: 'small' }
const limits = { tokensPerDay: 100_000, moneyPerDay: null } satisfies Contract.AppLimits
const summary = {
  id: 'app-1',
  name: 'standup timer',
  from: { roomId: 'room-1', title: 'Standup', file: files[0]! },
  madeBy: { id: 'designer', name: 'Designer' },
  version: 3,
  waiting: 4,
  refresh: { job: 'job-1' },
  asksModel: false,
  updatedAt: at,
} satisfies Contract.AppSummary
const version = {
  ...{ n: 3, by: you, at, note: 'Back to version 1' },
  state: 'accepted',
} satisfies Contract.AppVersion
const still = { run: false, reason: 'older', needs: 153 } satisfies Contract.AppScripts
const detail = {
  ...summary,
  versions: [version],
  model,
  limits,
  today: { tokens: 1_200, cost: null, calls: 2, unknown: 1 },
  problems: ['3 buttons use onclick, which doesn’t work in an app.'],
  dataAt: at,
  refreshProblem: null,
  paused: false,
  scripts: still,
} satisfies Contract.AppDetail
export const fromFile = {
  ...{ roomId: 'room-1', messageId: 'message-1' },
  ...{ file: files[0]!, etag: 'abc' },
}
export const messagesIn = [
  { type: 'ready' },
  { type: 'save', state: { left: [3, null, 'x'] } },
  { type: 'ask', id: 'q1', prompt: 'Name three teas.' },
  { type: 'pong', n: 1 },
] satisfies Contract.AppMessageIn[]
export const messagesOut = [
  { type: 'data', data: { tasks: 3 }, at },
  { type: 'state', state: null },
  { type: 'answer', id: 'q1', text: '' },
  { type: 'refused', id: 'q1', reason: 'Too many messages.' },
  { type: 'ping', n: 1 },
] satisfies Contract.AppMessageOut[]
export const appUpserted = { ...summary, deleted: false } satisfies Contract.AppUpserted
export const appDataChanged = { id: 'app-1', at } satisfies Contract.AppDataChanged

export const appCases = [
  ['AppDataValueSchema', { rows: [1, true] }, undefined],
  ['AppStateValueSchema', 'x', 'x'.repeat(64 * 1024)],
  ['AppIdSchema', 'app-1', ''],
  ['AppNameSchema', 'standup timer', ' \n '],
  ['AppVersionNumberSchema', 1, 0],
  ['AppFileSchema', files[1], { kind: 'typed', messageId: 'message-1', block: 0 }],
  ['AppRefreshSchema', refreshes[2], { job: 'job-1', recipeSchedule: 'recipe-1' }],
  ['AppSummarySchema', summary, { ...summary, version: null }],
  ['AppListSchema', { apps: [summary], scripts: { run: true } }, { apps: [summary] }],
  ['AppVersionStateSchema', 'waiting', 'running'],
  ['AppVersionSchema', version, { ...version, by: undefined }],
  ['AppLimitsSchema', limits, { ...limits, moneyPerDay: 0 }],
  ['AppScriptsSchema', still, { run: false }],
  ['AppDetailSchema', detail, summary],
  ['AppCheckRequestSchema', fromFile, { ...fromFile, file: { ...files[2]!, messageId: 'other' } }],
  ['AppCheckSchema', { name: 'timer', problems: [] }, { name: 'timer' }],
  ['AppCreateRequestSchema', { ...fromFile, name: 'timer' }, { ...fromFile, html: '<p>' }],
  ['AppVersionRequestSchema', fromFile, { ...fromFile, etag: undefined }],
  ['AppVersionSavedSchema', { app: detail, changed: false }, { app: detail }],
  ['AppPatchSchema', { limits, model: null }, {}],
  ['AppDataSchema', { data: null, at: null, state: 1 }, { data: null, at: null }],
  ['AppStateRequestSchema', { state: [] }, {}],
  ['AppRefreshRequestSchema', { why: 'opened' }, { why: 'scheduled' }],
  ['AppRefreshResponseSchema', { started: false, reason: 'Paused.' }, { started: false }],
  ['AppAskRequestSchema', { version: 2, prompt: 'x' }, { prompt: 'x' }],
  ['AppAskResponseSchema', { status: 'answered', text: 'Mint' }, { status: 'refused' }],
  ['AppMessageInSchema', messagesIn[1], { type: 'open', address: 'https://x.invalid' }],
  ['AppMessageOutSchema', messagesOut[0], { type: 'data' }],
  ['AppUpsertedSchema', appUpserted, summary],
  ['AppDataChangedSchema', appDataChanged, { id: 'app-1' }],
] as const satisfies ReadonlyArray<readonly [keyof typeof contract, unknown, unknown]>
