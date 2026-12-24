// RT.R3: where tools run, engine changes, outside MCP servers (contract section 24). Every secret here is made up.
const tool = {
  name: 'issues/list',
  description: 'Lists issues',
  digest: 'a'.repeat(64),
  level: 'ask',
  changed: false,
  gone: false,
  saysReadOnly: null,
}
const server = {
  id: 'example',
  label: 'Example',
  url: 'https://tools.example/mcp',
  local: false,
  auth: 'header',
  headerName: 'X-Example-Key',
  hasSecret: true,
  agentIds: ['builder'],
  tools: [tool],
}
const program = {
  ...{ command: 'npx', args: ['-y', 'notes@1.2.3'], env: ['NOTES_TOKEN'], network: 'none' },
  ...{ folders: [{ path: '/srv/notes', write: false }], source: null, code: null, state: 'fetch' },
  fetches: { from: 'npm', name: 'notes', version: '1.2.3' },
  ...{ digest: 'a'.repeat(64), running: false, problem: null, said: '' },
  ...{ changedAt: '2026-12-24T10:00:00.000Z', stored: false },
}
const putProgram = {
  ...{ command: 'node', args: ['server.mjs'], network: 'internet', source: '~/my-server' },
  ...{ folders: [], env: [{ name: 'NOTES_TOKEN', value: 'made-up' }], password: 'example' },
}
const createProgram = { ...putProgram, id: 'notes', label: 'Notes' }
const signIn = {
  ...{
    state: 'again',
    group: 'example',
    with: 'service',
    host: 'service.example',
    typesClient: true,
  },
  ...{
    clientId: 'example-client',
    clientKept: true,
    rights: [],
    since: '2026-12-24T08:00:00.000Z',
  },
  ...{
    elsewhere: true,
    wider: 'https://service.example/',
    trouble: null,
    stillCovers: ['gmail.read'],
  },
}
const typedClient = {
  clientId: 'example-client',
  clientSecret: 'made-up-secret',
  password: 'example',
}
const create = {
  id: 'example',
  label: 'Example',
  url: 'https://tools.example/mcp',
  local: false,
  auth: 'bearer',
  secret: 'made-up-secret',
  password: 'example',
}
const preview = {
  from: 'score',
  to: 'codex',
  blockers: [{ kind: 'lead', id: 'room-1', label: 'Release notes', target: 'room' }],
  instructions: { text: 'Careful builder.', bytes: 16, limit: 32_768, digest: 'a'.repeat(64) },
  access: 'read-only',
}

export const scoreToolCases = [
  ['SandboxKindSchema', 'local', 'none'],
  ['ApprovalPlaceKindSchema', 'shared-desk', 'none'],
  ['ApprovalClosedReasonSchema', 'settings_changed', 'superseded'],
  ['MakeAgentFolderRequestSchema', { password: 'example' }, { path: '/tmp' }],
  [
    'ApprovalPlaceSchema',
    { kind: null, network: false, folder: null },
    { kind: 'none', network: false, folder: null },
  ],
  [
    'SandboxStatusSchema',
    {
      docker: { ready: false, reason: 'Docker isn’t running.' },
      local: { ready: true, reason: null, note: 'Commands run without a memory limit.' },
      desk: { ready: false, reason: 'Xvnc is missing.' },
    },
    {
      docker: { ready: true, reason: null },
      local: { ready: true, reason: null, note: null },
    },
  ],
  [
    'EngineChangePreviewSchema',
    preview,
    {
      ...preview,
      blockers: [{ kind: 'chat', id: 'room-1', label: 'Release notes', target: 'room' }],
    },
  ],
  [
    'PutEngineRequestSchema',
    { engine: 'codex', confirm: true, password: 'example' },
    { engine: 'codex', confirm: false },
  ],
  [
    'EngineChangedSchema',
    {
      engine: 'score',
      reset: ['network', 'sandbox', 'grants'],
      taken: [{ field: 'instructions', from: 'codex' }],
    },
    { engine: 'score', reset: ['network'], taken: [{ field: 'persona', from: 'codex' }] },
  ],
  ['McpServerIdSchema', 'example-2', 'example_2'],
  ['McpAuthSchema', 'bearer', 'basic'],
  ['McpToolLevelSchema', 'run', 'always'],
  ['McpToolSchema', tool, { ...tool, digest: 'short' }],
  ['McpServerSchema', server, { ...server, url: 'file:///etc/example' }],
  ['ProgramNetworkSchema', 'internet', 'host'],
  ['ProgramFolderSchema', { path: '/srv/notes', write: true }, { path: 'notes', write: true }],
  ['ConnectorProgramSchema', program, { ...program, env: [{ name: 'NOTES_TOKEN', value: 'x' }] }],
  ['CreateProgramRequestSchema', createProgram, { ...createProgram, password: undefined }],
  [
    'PutProgramRequestSchema',
    { ...putProgram, env: [{ name: 'NOTES_TOKEN' }] },
    // What can't be seen can't be approved.
    { ...putProgram, args: ['server.mjs\u202e'] },
  ],
  ['FetchProgramRequestSchema', { digest: 'a'.repeat(64) }, {}],
  [
    'ApproveProgramRequestSchema',
    { digest: 'a'.repeat(64), password: 'example', keep: true },
    { digest: 'a'.repeat(64) },
  ],
  ['ConnectorSignInSchema', signIn, { ...signIn, rights: ['gmail.send'] }],
  ['GoogleRightSchema', 'gmail.read', 'gmail.send'],
  [
    'StartSignInRequestSchema',
    typedClient,
    { clientSecret: 'made-up-secret', password: 'example' },
  ],
  [
    'StartGoogleSignInRequestSchema',
    { ...typedClient, rights: ['gmail.read', 'calendar.read'] },
    { ...typedClient, rights: [] },
  ],
  [
    'StartSignInResponseSchema',
    { address: 'https://service.example/authorize?a=b' },
    { address: 'javascript:alert(1)' },
  ],
  [
    'FinishSignInRequestSchema',
    { state: 'a'.repeat(43), code: 'made-up' },
    { state: 'short', code: 'made-up' },
  ],
  ['FinishSignInResponseSchema', { ids: ['example'] }, { ids: [] }],
  ['SignOutRequestSchema', {}, { all: true }],
  ['ConnectorUpdatedSchema', { id: 'example' }, { id: '' }],
  ['McpServersResponseSchema', { items: [server, { ...server, signIn }] }, { items: [create] }],
  ['CreateMcpServerRequestSchema', create, { ...create, auth: 'none' }],
  ['PatchMcpServerRequestSchema', { label: 'Mine' }, { password: 'example' }],
  ['TestMcpServerRequestSchema', {}, { url: 'https://tools.example' }],
  ['PutMcpServerAgentsRequestSchema', { agentIds: [] }, { agentIds: [''] }],
  [
    'PutMcpToolLevelRequestSchema',
    { level: 'off', digest: 'a'.repeat(64) },
    { level: 'run', digest: 'a'.repeat(64) },
  ],
  [
    'RunMcpToolsRequestSchema',
    { tools: [{ name: 'search', digest: 'a'.repeat(64) }], password: 'made-up' },
    { tools: [], password: 'made-up' },
  ],
] as const
