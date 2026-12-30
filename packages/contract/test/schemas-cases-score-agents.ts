// RT.R2: model providers, profiles of Score agents, prices (contract section 23). Every key and password here is made up.
const provider = {
  id: 'local-models',
  kind: 'openai-compatible',
  label: 'Local models',
  baseUrl: 'http://127.0.0.1:9000/v1',
  local: true,
  pricing: 'free',
}
const shown = {
  ...provider,
  key: { source: 'stored', last4: 'wxyz' },
  keyProblem: null,
  inUseBy: ['builder'],
}
const choice = { providerId: 'local-models', model: 'example/large' }
const reader = { agentId: 'lead', name: 'Lead', engine: 'hermes' }
const model = { model: 'example/large', label: 'Example large', contextTokens: 128_000 }
const text = { text: 'Careful builder.', revision: 1 }
const style = { color: '#19C39A', shape: 'hexagon' }
const putKey = { key: 'k'.repeat(16), password: 'example', acceptReaders: ['lead'] }
const create = {
  id: 'builder',
  name: 'Builder',
  role: 'Builds',
  style,
  model: choice,
  effort: 'high',
}
const profile = {
  id: 'builder',
  name: 'Builder',
  role: '',
  persona: text,
  instructions: { text: '', revision: 0 },
  model: choice,
  effort: null,
  fallbacks: [choice, choice, choice],
  sandbox: 'docker',
  network: false,
  workspace: null,
  screen: false,
  desktop: false,
  webSearch: true,
}
const services = {
  tavily: { label: 'Tavily', cost: 'Some cents', last4: 'wxyz', keyLost: false },
  searxng: { label: 'SearXNG', cost: 'Free', address: null, local: false },
  chatgpt: { label: 'Codex', cost: 'Your plan', state: 'signed_out' },
}
const price = {
  model: 'example/large',
  inputUsd: 0,
  outputUsd: 100_000,
  cacheReadUsd: null,
  cacheWriteUsd: 1.25,
}

const codingRow = {
  ...{ agentId: 'builder', runtime: 'codex', runs: 2, usd: 1.5, atMost: true },
  ...{ tokensIn: 2400, tokensCached: null, tokensOut: 150 },
}
const searches = { id: 'anthropic', label: 'Anthropic', cost: 'About 1 cent for each search.' }
export const scoreAgentCases = [
  [
    'WebSourceSchema',
    { url: 'https://example.com/a', title: 'A page', age: null },
    { url: 'javascript:alert(1)', title: 'A page', age: null },
  ],
  [
    'WebSearchChoiceSchema',
    { use: 'on', providerId: 'anthropic', model: null },
    { use: 'on', providerId: 'anthropic' },
  ],
  ['WebSearchConnectionSchema', searches, { ...searches, cost: 1 }],
  [
    'WebSearchSettingSchema',
    { choice: { use: 'auto' }, now: searches, model: null, connections: [searches], services },
    { choice: { use: 'yes' }, now: null, model: null, connections: [], services },
  ],
  ['WebSearchServiceIdSchema', 'searxng', 'brave'],
  ['ChatgptSearchStateSchema', 'ready', 'signed_in'],
  [
    'WebSearchServicesSchema',
    services,
    { ...services, tavily: { ...services.tavily, last4: 'a whole key' } },
  ],
  [
    'PutSearxngRequestSchema',
    { address: 'http://localhost:8888', local: true },
    { address: 'http://localhost:8888' },
  ],
  ['SearxngTestSchema', { result: 'json_off' }, { result: 'no' }],
  ['ModelProviderIdSchema', 'local-models', 'local-origin'],
  ['ModelProviderKindSchema', 'google', 'xai'],
  ['ModelPricingSchema', 'person', 'unknown'],
  ['ModelKeyProblemSchema', 'env_no_origin', 'missing'],
  ['ModelProviderSchema', shown, { ...shown, key: { source: 'stored', last4: 'vwxyz' } }],
  ['ModelProvidersResponseSchema', { items: [shown] }, { items: [provider] }],
  ['CreateModelProviderRequestSchema', provider, { ...provider, key: 'k'.repeat(16) }],
  ['PatchModelProviderRequestSchema', { label: 'Mine' }, { password: 'example' }],
  ['KeyReaderSchema', reader, { ...reader, engine: 'opencode' }],
  ['KeyReadersResponseSchema', { items: [reader] }, { items: ['lead'] }],
  ['PutModelKeyRequestSchema', putKey, { ...putKey, key: 'k'.repeat(15) }],
  ['DeleteModelKeyRequestSchema', { password: 'example' }, {}],
  ['ModelNameSchema', 'm'.repeat(200), 'm'.repeat(201)],
  ['ProviderModelSchema', model, { ...model, contextTokens: 0 }],
  [
    'ProviderModelsResponseSchema',
    { items: [{ ...model, contextTokens: null }] },
    { items: Array.from({ length: 2001 }, () => model) },
  ],
  ['ModelChoiceSchema', choice, { ...choice, key: 'k'.repeat(16) }],
  ['ProfileSectionSchema', 'instructions', 'soul'],
  ['ProfileTextSchema', { text: '', revision: 0 }, { text: '', revision: -1 }],
  ['AgentProfileSchema', profile, { id: 'builder', name: 'Builder' }],
  [
    'NewScoreAgentSchema',
    { ...profile, folderProblem: 'There is already something there.' },
    { ...profile, folderProblem: 1 },
  ],
  ['ScoreAgentCreateSchema', { ...create, workspace: null }, { ...create, sandbox: 'local' }],
  ['PatchAgentProfileRequestSchema', { effort: null }, {}],
  ['PutProfileTextRequestSchema', { text: '', baseRevision: 0 }, { text: '' }],
  [
    'PriceStatusSchema',
    {
      updateDaily: true,
      source: 'models.dev',
      fetchedAt: null,
      stale: true,
      held: 0,
      lastProblem: null,
    },
    { updateDaily: true, source: 'models.dev', stale: false, held: 0, lastProblem: null },
  ],
  ['PutPriceSettingsSchema', { updateDaily: false }, { updateDaily: false, source: 'person' }],
  ['ApiPriceSchema', { usd: null }, { usd: 1, atMost: false }],
  [
    'CodingAgentsReportSchema',
    { usd: 1.5, rows: [codingRow], noPrice: [{ model: null, runs: 1 }] },
    { usd: 1.5, rows: [{ ...codingRow, runtime: 'score' }] },
  ],
  ['ContextTokensSchema', 128_000, 999],
  ['PersonPriceRequestSchema', price, { ...price, outputUsd: 100_001 }],
  ['PutPersonPriceRequestSchema', { ...price, pictures: true }, { ...price, pictures: 'yes' }],
  [
    'PersonPricesResponseSchema',
    { items: [price], pictures: [price.model] },
    { items: [{ ...price, model: undefined }] },
  ],
] as const
