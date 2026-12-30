import * as contract from '../src/index.ts'

const RUN_ID = '3f0c1f4e-7a55-4c0b-9d52-0d7f6f1f8a11'

const app = {
  ...{ command: 'npm run dev', address: 'http://localhost:3000', values: ['MODE'] },
  database: 'DATABASE_URL',
}
const apps = { unready: null, needsPostgres: null, folders: [{ folder: '/work/shop', app }] }
const put = {
  ...{ folder: '/work/shop', command: 'npm run dev', address: 'http://localhost:3000' },
  ...{ database: null, password: 'made up' },
}
const finding = {
  ...{ n: 1, round: 1, by: 'reviewer', title: 'Cut off', severity: 'high', steps: 'Open it.' },
  ...{ shouldBe: 'Whole.', page: '/orders', width: 390, height: 844, picture: '/api/media/m1' },
  ...{ state: 'open', seen: null, createdAt: '2026-12-28T10:00:00.000Z' },
}
export const codingCases = [
  // PLAN 7.2: coding agents
  ['RuntimeSchema', 'opencode', 'gemini'],
  ['EngineSchema', 'claude-code', contract.PastProgramSchema.options[0]],
  ['PastProgramSchema', contract.PastProgramSchema.options[0], 'codex'],
  ['PastAgentsSchema', { news: null }, { news: '' }],
  ['ChangeableEngineSchema', 'codex', 'claude-code'],
  ['CostKindSchema', 'estimated', 'free'],
  ['CodingRuntimeSchema', 'opencode', 'score'],
  ['OfferedCodingRuntimeSchema', 'claude-code', 'opencode'],
  // RT.CX-1
  ['CodingSignedInSchema', 'signed_out', 'no'],
  [
    'SignInAddressSchema',
    'https://auth.openai.com/codex/device',
    'https://auth.openai.com.example.com/codex/device',
  ],
  ['SignInCodeSchema', 'TEST-00000', 'test-00000'],
  ['CodingSignInOutcomeSchema', 'expired', 'late'],
  ['CodingSignInRunSchema', { id: RUN_ID, state: 'starting' }, { id: 'one', state: 'starting' }],
  [
    'CodingSignInSchema',
    { status: 'signed_in', run: { id: RUN_ID, state: 'ended', outcome: 'signed_in' } },
    { status: 'signed_in', run: null, output: 'text of the program' },
  ],
  ['StartCodingSignInRequestSchema', { password: 'example' }, {}],
  // RT.CC-1
  ['PersonalCodingRuntimeSchema', 'claude-code', 'codex'],
  ['RequestedCodingRuntimeSchema', 'claude-code', 'opencode'],
  ['CodingPermissionSchema', 'workspace-write', 'root'],
  ['CliStateSchema', 'untested_version', 'broken'],
  [
    'CodingRuntimeInfoSchema',
    {
      runtime: 'claude-code',
      label: 'Claude Code',
      state: 'ready',
      version: '2.1.295',
      testedVersions: ['2.1.295'],
      quota: 'Uses your Claude plan quota.',
      message: null,
      unverifiedPermissions: [],
    },
    { runtime: 'claude-code', label: 'Claude Code', state: 'ready' },
  ],
  [
    'CodingQuotaWindowSchema',
    { name: '5 hours', usedPercent: 6, resetsAt: '2026-10-16T05:40:00.000Z' },
    { name: 'month', usedPercent: 6, resetsAt: null },
  ],
  [
    'CodingQuotaSchema',
    {
      runtime: 'codex',
      seenAt: '2026-10-16T05:40:00.000Z',
      source: 'log',
      windows: [{ name: 'week', usedPercent: null, resetsAt: null }],
    },
    {
      runtime: 'codex',
      seenAt: '2026-10-16T05:40:00.000Z',
      source: 'log',
      windows: [{ name: 'week', usedPercent: 101, resetsAt: null }],
    },
  ],
  ['CodingQuotaResponseSchema', { quota: null }, { quota: { runtime: 'codex' } }],
  [
    'CodingModelOptionSchema',
    { id: 'gpt-6.1-sol', name: 'GPT-6.1 Sol', description: 'Fast.', efforts: ['low', 'high'] },
    { id: '', name: 'No id' },
  ],
  [
    'CodingModelsResponseSchema',
    { models: [{ id: 'opus', name: 'Opus' }], source: 'aliases' },
    { models: [], source: 'file' },
  ],
  ['CodingRuntimesResponseSchema', { items: [] }, { items: [{ runtime: 'nope' }] }],
  [
    'CodingAgentSchema',
    {
      id: 'coder',
      name: 'Coder',
      role: '',
      instructions: 'Be brief.',
      instructionsEtag: '0123456789abcdef',
      runtime: 'codex',
      workspace: '/work/coder',
      permission: 'read-only',
      model: null,
      effort: null,
      advisorModel: null,
      style: { color: '#19C39A', shape: 'hexagon' },
      quota: 'Uses your ChatGPT plan quota.',
      quotaFloorPercent: 10,
      maySchedule: false,
      browser: false,
      desktop: false,
      box: { on: true, problem: null },
      cli: { state: 'ready', version: '0.160.1', testedVersions: ['0.160.1'], problem: null },
      heldGroups: [{ runId: 'cr_1', pgid: 4242, canRelease: true }],
      createdAt: '2026-10-09T10:00:00.000Z',
    },
    { id: 'coder' },
  ],
  // A browser for it, and the app it looks at (decisions 249 to 252).
  ['WorkAppSchema', app, { ...app, values: undefined }],
  ['WorkAppsSchema', apps, { ...apps, folders: [{ folder: '/work/shop' }] }],
  [
    'WorkAppPutSchema',
    { ...put, values: [{ name: 'MODE', value: 'test' }, { name: 'KEPT' }] },
    { ...put, values: [{ name: 'MODE' }, { name: 'MODE' }] },
  ],
  ['WorkAppDropSchema', { folder: '/work/shop' }, { folder: '' }],
  ['GoalFindingSchema', finding, { ...finding, state: 'gone' }],
  ['CodingAgentsResponseSchema', { items: [] }, { items: 'none' }],
  ['CodingBoxSchema', { on: true, problem: 'The box can’t start.' }, { on: 'yes', problem: null }],
  [
    'CodingBackendSchema',
    {
      kind: 'unit',
      note: 'Runs as a supervised system service.',
      checks: [{ name: 'linger', ok: true, detail: 'linger enabled' }],
      checkedAt: '2026-10-12T10:00:00.000Z',
    },
    { kind: 'container', note: '', checks: [], checkedAt: 'now' },
  ],
  [
    'CodingAgentCreateSchema',
    {
      id: 'coder',
      name: 'Coder',
      role: '',
      instructions: '',
      runtime: 'claude-code',
      permission: 'workspace-write',
      style: { color: '#19C39A', shape: 'hexagon' },
    },
    {
      id: 'Bad Name',
      name: 'Coder',
      runtime: 'claude-code',
      style: { color: '#19C39A', shape: 'hexagon' },
    },
  ],
  [
    'CodingAgentPatchSchema',
    { permission: 'read-only', effort: null },
    { password: 'only a password' },
  ],
] as const satisfies ReadonlyArray<readonly [keyof typeof contract, unknown, unknown]>
