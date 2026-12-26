// RT.U5-1: Home (contract section 31).
const main = { agentId: 'lead', roomId: 'r', jobId: 'j' }
const passed = { taskId: 't', messageId: 'm', held: false, byRule: false }
const rules = {
  ...{ read: 'do', draft: 'do', give: 'do', meeting: 'ask' },
  ...{ send: 'ask', publish: 'ask', delete: 'ask', buy: 'never' },
}
const sent = {
  messageId: 'm',
  agentId: 'builder',
  roomId: 'r2',
  text: 'Hello',
  at: '2026-12-25T08:00:00.000Z',
  state: 'answered',
  answer: 'Hi',
}

export const homeCases = [
  ['MainAgentSchema', main, { agentId: 'lead' }],
  ['PutMainAgentRequestSchema', { agentId: null }, {}],
  ['PassedWorkSchema', passed, { taskId: 't', messageId: 'm', held: false }],
  ['HomeAnswerStateSchema', 'waiting', 'done'],
  ['HomeSentSchema', sent, { ...sent, state: 'sent' }],
  [
    'HomeResponseSchema',
    { asOfSeq: 1, main, candidates: ['lead'], passed: [passed], sent: [sent] },
    { asOfSeq: 1, main },
  ],
  ['ActionKindSchema', 'publish', 'money'],
  ['ActionRuleSchema', 'never', 'always'],
  // Each kind has a rule: one that is missing is no "do it".
  ['ActionRulesSchema', rules, { ...rules, buy: undefined }],
  [
    'HomeRulesResponseSchema',
    { asOfSeq: 1, main: { agentId: 'lead', rules } },
    { asOfSeq: 1, main: { agentId: 'lead' } },
  ],
  [
    'PutHomeRuleRequestSchema',
    { agentId: 'lead', kind: 'send', rule: 'do', password: 'p' },
    { agentId: 'lead', kind: 'send', rule: 'do', verified: true },
  ],
  [
    'PutStartAnywayRequestSchema',
    { giver: 'lead', agentId: 'builder', on: true, password: 'p' },
    { giver: 'lead', agentId: 'builder', on: true, verified: true },
  ],
  ['HomeChangedSchema', { main: 'lead' }, { main: 'lead', extra: 1 }],
] as const
