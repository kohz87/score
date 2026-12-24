// RT.U5-1: Home (contract section 31).
const main = { agentId: 'lead', roomId: 'r', jobId: 'j' }
const passed = { taskId: 't', messageId: 'm', held: false }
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
  ['PassedWorkSchema', passed, { taskId: 't', messageId: 'm' }],
  ['HomeAnswerStateSchema', 'waiting', 'done'],
  ['HomeSentSchema', sent, { ...sent, state: 'sent' }],
  [
    'HomeResponseSchema',
    { asOfSeq: 1, main, candidates: ['lead'], passed: [passed], sent: [sent] },
    { asOfSeq: 1, main },
  ],
  ['HomeChangedSchema', { main: 'lead' }, { main: 'lead', extra: 1 }],
] as const
