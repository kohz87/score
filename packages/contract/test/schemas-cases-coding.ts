import * as contract from '../src/index.ts'

const RUN_ID = '3f0c1f4e-7a55-4c0b-9d52-0d7f6f1f8a11'

export const codingCases = [
  // PLAN 7.2: coding agents
  ['RuntimeSchema', 'opencode', 'gemini'],
  ['EngineSchema', 'claude-code', 'antigravity'],
  ['ChangeableEngineSchema', 'codex', 'claude-code'],
  ['CostKindSchema', 'estimated', 'free'],
  ['CodingRuntimeSchema', 'opencode', 'score'],
  ['OfferedCodingRuntimeSchema', 'codex', 'claude-code'],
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
  ['SwitchedCodingRuntimeSchema', 'claude-code', 'codex'],
  ['CodingAtOnceSchema', 3, 4],
  [
    'CodingSwitchSchema',
    {
      ...{ runtime: 'claude-code', label: 'Claude Code', on: true, atOnce: 1 },
      program: { state: 'ready', version: '2.1.302', message: null, signedIn: 'signed_in' },
    },
    // Whatever else the program says of the account has no place here.
    {
      ...{ runtime: 'claude-code', label: 'Claude Code', on: true, atOnce: 1 },
      program: {
        ...{ state: 'ready', version: '2.1.302', message: null, signedIn: 'signed_in' },
        email: 'someone',
      },
    },
  ],
  [
    'CodingSwitchesResponseSchema',
    {
      items: [
        { runtime: 'claude-code', label: 'Claude Code', on: false, atOnce: 1, program: null },
      ],
    },
    { items: [{ runtime: 'claude-code' }] },
  ],
  ['CodingSwitchPatchSchema', { on: false }, { password: 'only this' }],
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
      warning: null,
    },
    { runtime: 'claude-code', label: 'Claude Code', state: 'ready' },
  ],
  // RT.CX-1: signing Codex in from the browser
  ['CodingSignedInSchema', 'unknown', 'maybe'],
  [
    'SignInAddressSchema',
    'https://auth.openai.com/codex/device',
    'https://auth.openai.com.example.com/codex/device',
  ],
  ['SignInCodeSchema', 'ABCD-12345', 'abcd-12345'],
  ['CodingSignInOutcomeSchema', 'unconfirmed', 'waiting'],
  [
    'CodingSignInRunSchema',
    {
      id: '5f0c9a52-6d3e-4c1a-9f0b-2a7d1c3e4b5f',
      state: 'waiting',
      address: 'https://auth.openai.com/codex/device',
      code: 'ABCD-12345',
      secondsLeft: 900,
    },
    // How it ended is missing.
    { id: '5f0c9a52-6d3e-4c1a-9f0b-2a7d1c3e4b5f', state: 'ended' },
  ],
  ['CodingSignInSchema', { status: 'signed_out', run: null }, { status: 'signed_out' }],
  ['StartCodingSignInRequestSchema', { password: 'made up' }, { password: 'x'.repeat(1025) }],
  [
    'CodingUsageGroupSchema',
    {
      name: 'Gemini Pro',
      fiveHourRemainingPercent: 82,
      fiveHourResets: 'resets in 3h',
      weeklyRemainingPercent: null,
      weeklyResets: null,
    },
    { name: 'Gemini Pro', fiveHourRemainingPercent: 120 },
  ],
  [
    'CodingUsageSchema',
    {
      runtime: 'antigravity',
      fetchedAt: '2026-10-11T00:00:00.000Z',
      groups: [],
      text: 'table',
    },
    { runtime: 'nope', fetchedAt: 'yesterday', groups: [], text: 'x' },
  ],
  [
    'CodingQuotaWindowSchema',
    { name: '5 hours', group: null, usedPercent: 6, resetsAt: '2026-10-16T05:40:00.000Z' },
    { name: 'month', group: null, usedPercent: 6, resetsAt: null },
  ],
  [
    'CodingQuotaSchema',
    {
      runtime: 'codex',
      seenAt: '2026-10-16T05:40:00.000Z',
      source: 'log',
      windows: [{ name: 'week', group: 'Gemini Models', usedPercent: null, resetsAt: null }],
    },
    {
      runtime: 'codex',
      seenAt: '2026-10-16T05:40:00.000Z',
      source: 'log',
      windows: [{ name: 'week', group: null, usedPercent: 101, resetsAt: null }],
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
      cli: { state: 'ready', version: '0.160.1', testedVersions: ['0.160.1'], problem: null },
      heldGroups: [{ runId: 'cr_1', pgid: 4242, canRelease: true }],
      createdAt: '2026-10-09T10:00:00.000Z',
    },
    { id: 'coder' },
  ],
  ['CodingAgentsResponseSchema', { items: [] }, { items: 'none' }],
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
