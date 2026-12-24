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
  ['McpServersResponseSchema', { items: [server] }, { items: [create] }],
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
